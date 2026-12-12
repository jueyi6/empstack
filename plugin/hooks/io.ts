import type { EngineInterface } from 'claude-code'

import { configDir, languageFile, placesOf, report, stateRoot, switchesFile, teEnv, teHome } from './config'
import type { Io } from './lib/io.mjs'
import { under } from './lib/paths.mjs'
import { findGit, findShell } from './lib/programs.mjs'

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

// Another process reads the file whole or the one before. Windows refuses the rename while one has it open, so it is tried for up to a second, as lib/store.mjs does.
let copies = 0
async function replace($: EngineInterface, path: string, text: string) {
  const temp = `${path}.${Date.now()}.${copies++}.tmp`
  await $.fs.write(temp, text)
  const end = Date.now() + 1000
  for (let tries = 1; ; tries++)
    try {
      return await $.fs.rename(temp, path)
    } catch (error) {
      if (Date.now() > end) {
        await $.fs.remove(temp).catch(() => undefined)
        throw error
      }
      await new Promise(done => setTimeout(done, Math.min(tries * 2, 20)))
    }
}

async function placesOfPrograms($: EngineInterface) {
  return {
    windows: (await $.session.info()).platform === 'windows',
    gitBash: await $.env.get('CLAUDE_CODE_GIT_BASH_PATH'),
    path: (await $.env.get('PATH')) ?? (await $.env.get('Path')),
    exists: (path: string) => $.fs.exists(path).catch(() => false),
  }
}
let shell: Promise<string | undefined> | undefined
function sh($: EngineInterface) {
  shell ??= placesOfPrograms($).then(findShell).catch(() => undefined)
  return shell
}
let gitPath: Promise<string | undefined> | undefined
async function git($: EngineInterface, args: string[], timeoutMs: number) {
  gitPath ??= placesOfPrograms($).then(findGit).catch(() => undefined)
  const program = await gitPath
  if (!program) return
  const { exitCode, stdout } = await $.process.run([program, ...args], { timeoutMs })
  return { status: exitCode, stdout }
}

// The shell ends at once and leaves its command running. One that kept the shell's output open would hold `$.process.run` until it ends.
const DETACHED = 'trap "" HUP; log=$1; shift; "$@" >>"$log" 2>&1 </dev/null &'

// What a hook left to do after its answer; a Python run and the next event's hook commands read it, so both wait for it.
let saving: Promise<unknown> = Promise.resolve()
export const saved = () => saving

// One event's io: its environment is read once.
export function io($: EngineInterface): Io {
  const root = $.plugin.root
  let read: ReturnType<typeof placesOf> | undefined
  const places = () => (read ??= placesOf($))
  let state: Promise<string> | undefined
  const env = () => $.process.hookEnv()
  return {
    read: path => after(path).then(() => $.fs.read(path)).catch(() => undefined),
    exists: path => $.fs.exists(path).catch(() => false),
    list: path => $.fs.list(path).then(entries => entries.map(({ name, mtimeMs }) => ({ name, mtime: mtimeMs })), () => []),
    head: (path, bytes) => $.fs.read(path, { offset: 0, length: bytes }).catch(() => undefined),
    tail: (path, bytes) => tail($, path, bytes).catch(() => undefined),
    readFrom: (path, from, maxBytes) => readFrom($, path, from, maxBytes).catch(() => undefined),
    write: (path, text) => write($, path, text),
    later: async work => {
      saving = saving.then(work).catch(error => report($, 'after the answer', error))
    },
    remove: path => $.fs.remove(path).catch(() => undefined),
    replace: (path, text) => replace($, path, text),
    realPath: path => $.fs.stat(path, { resolve: true }).then(stat => stat.realPath, () => undefined),
    git: (args, ms) => git($, args, ms).catch(() => undefined),
    isWindows: async () => (await $.session.info()).platform === 'windows',
    isMac: async () => (await $.session.info()).platform === 'macos',
    isCompacting: async () => (await $.env.get('EMPSTACK_COMPACTING')) === '1',
    claim: async path => !claimed.has(path) && Boolean(claimed.add(path)),
    create: async path => (await $.fs.write(path, '', { ifVersion: 0 })).isSet,
    mtime: path => $.fs.stat(path).then(stat => stat.mtimeMs, () => undefined),
    restore: async (cwd, tools) => {
      const shell = await sh($)
      if (!shell) return
      const argv = [shell, under(root, 'te', 'scripts', 'te'), '--cwd', cwd, 'toolprune', 'restore', '--hook', ...tools]
      await $.process.run(argv, { timeoutMs: 4000, env: await env() }).catch(() => undefined)
    },
    wait: ms => new Promise(done => setTimeout(done, ms)),
    report: (where, error) => report($, where, error),
    stateRoot: () => (state ??= stateRoot($, places())),
    claudeDir: () => configDir($, places()),
    switchesFile: () => switchesFile($, places()),
    languageFile: () => languageFile($, places()),
    ask: (question, header, options) => $.ui.ask(question, { header, options }),
    agents: () => $.agent.list().catch(() => []),
    pluginRoot: root,
    te: {
      home: () => teHome($, places()),
      env: () => teEnv($),
      run: async (args, cwd, stdin = '') => {
        await saving
        const shell = await sh($)
        if (!shell) throw new Error('no sh found to run te')
        const argv = [shell, under(root, 'te', 'scripts', 'te'), ...args, '--host', 'claude', '--cwd', cwd]
        return (await $.process.run(argv, { stdin, timeoutMs: 20_000, env: await env() })).stdout
      },
      start: async (args, cwd, log) => {
        const shell = await sh($)
        if (!shell) throw new Error('no sh found to run te')
        const argv = [shell, '-c', DETACHED, 'sh', log, shell, under(root, 'te', 'scripts', 'te'), ...args, '--host', 'claude', '--cwd', cwd]
        await $.process.run(argv, { timeoutMs: 10_000, env: await env() })
      },
    },
  }
}
