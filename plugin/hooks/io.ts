import type { EngineInterface } from 'claude-code'

import { configDir, report, stateRoot, under } from './config'
import { findShell, isSet } from './lib/posttool.mjs'
import type { PostToolIo } from './lib/posttool.mjs'


const READ_MAX = 4 * 1024 * 1024

const fromBase64 = (base64: string) => (Uint8Array as unknown as { fromBase64(text: string): Uint8Array }).fromBase64(base64)

async function bytesFrom($: EngineInterface, path: string, start: number, size: number) {
  const parts: Uint8Array[] = []
  for (let at = start; at < size; at += READ_MAX) parts.push(fromBase64((await $.fs.read(path, { as: 'bytes', offset: at, length: Math.min(READ_MAX, size - at) })).base64))
  const all = new Uint8Array(size - start)
  parts.reduce((at, part) => (all.set(part, at), at + part.length), 0)
  return all
}

async function tail($: EngineInterface, path: string, bytes: number) {
  const { size } = await $.fs.stat(path)
  const start = Math.max(0, size - bytes)
  const text = new TextDecoder().decode(await bytesFrom($, path, start, size))
  return start === 0 ? text : text.slice(text.indexOf('\n') + 1)
}

async function readFrom($: EngineInterface, path: string, from: number, maxBytes: number) {
  const { size } = await $.fs.stat(path)
  const at = from <= size ? from : 0
  const start = Math.max(at, size - maxBytes)
  const read = await bytesFrom($, path, start, size)
  const whole = read.lastIndexOf(10) + 1
  const text = new TextDecoder().decode(read.subarray(0, whole))
  const lines = (start === at ? text : text.slice(text.indexOf('\n') + 1)).split('\n')
  return { lines: lines.filter(line => line.trim()), end: start + whole }
}

// Writes in flight by path: parallel hooks run at once in this process, so a write starts after the previous one on the same file ends.
const writing = new Map<string, Promise<unknown>>()
const after = (path: string) => writing.get(path) ?? Promise.resolve()
function write($: EngineInterface, path: string, text: string) {
  const done = after(path).then(() => $.fs.write(path, text))
  const settled = done.catch(() => undefined)
  writing.set(path, settled)
  void settled.then(() => writing.get(path) === settled && writing.delete(path))
  return done
}
const claimed = new Set<string>()

let shell: Promise<string | undefined> | undefined
async function findSh($: EngineInterface) {
  return findShell({
    windows: (await $.session.info()).platform === 'windows',
    gitBash: await $.env.get('CLAUDE_CODE_GIT_BASH_PATH'),
    path: (await $.env.get('PATH')) ?? (await $.env.get('Path')),
    exists: path => $.fs.exists(path).catch(() => false),
  })
}
function sh($: EngineInterface) {
  shell ??= findSh($).catch(() => undefined)
  return shell
}

export function io($: EngineInterface): PostToolIo {
  const root = $.plugin.root
  const env = () => $.process.hookEnv()
  return {
    read: path => after(path).then(() => $.fs.read(path)).catch(() => undefined),
    exists: path => $.fs.exists(path).catch(() => false),
    list: path => $.fs.list(path).then(entries => entries.map(entry => entry.name), () => []),
    head: (path, bytes) => $.fs.read(path, { offset: 0, length: bytes }).catch(() => undefined),
    tail: (path, bytes) => tail($, path, bytes).catch(() => undefined),
    readFrom: (path, from, maxBytes) => readFrom($, path, from, maxBytes).catch(() => undefined),
    write: (path, text) => write($, path, text),
    claim: async path => !claimed.has(path) && Boolean(claimed.add(path)),
    restore: async (cwd, tools) => {
      const shell = await sh($)
      if (!shell) return
      const argv = [shell, under(root, 'te', 'scripts', 'te'), '--cwd', cwd, 'toolprune', 'restore', ...tools]
      await $.process.run(argv, { timeoutMs: 4000, env: await env() }).catch(() => undefined)
    },
    report: (where, error) => report($, where, error),
    stateRoot: () => stateRoot($),
    claudeDir: () => configDir($),
    switchesFile: async () => (await $.env.get('EMPSTACK_SWITCHES_FILE')) || under((await configDir($)) ?? '', 'empstack', 'switches.md'),
    languageFile: async () => (await $.env.get('EMPSTACK_LANGUAGE_FILE')) || under((await configDir($)) ?? '', 'empstack', 'language.json'),
    pluginRoot: root,
    te: {
      // Where hosts.py and paths.py put it: TOKENECONOMIZER_HOME, else
      // .tokeneconomizer in the home folder, which Python finds on Windows in USERPROFILE.
      home: async () => {
        const [disabled, sidecall, set, profile, home, info] = await Promise.all([
          $.env.get('TE_DISABLE'),
          $.env.get('TE_SIDECALL'),
          $.env.get('TOKENECONOMIZER_HOME'),
          $.env.get('USERPROFILE'),
          $.env.get('HOME'),
          $.session.info(),
        ])
        if (isSet(disabled) || isSet(sidecall)) return undefined
        const base = info.platform === 'windows' ? profile || home : home || profile
        return set || (base ? under(base, '.tokeneconomizer') : '')
      },
      run: async input => {
        const shell = await sh($)
        if (!shell) throw new Error('no sh found to run te-hook')
        const argv = [shell, under(root, 'te', 'scripts', 'te-hook'), '--host', 'claude']
        return (await $.process.run(argv, { stdin: JSON.stringify(input), timeoutMs: 60_000, env: await env() })).stdout
      },
    },
  }
}
