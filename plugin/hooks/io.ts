import type { EngineInterface } from 'claude-code'

import { isCompacting } from './compaction'
import { configDir, languageFile, placesOf, report, stateRoot, switchesFile, teEnv, teHome } from './config'
import { isAutoMemoryOn, slimMemory } from './lib/entry.mjs'
import { lastBytes, linesPast } from './lib/file-window.mjs'
import type { Io } from './lib/io.mjs'
import { isAbsolute, under } from './lib/paths.mjs'
import { NONE } from './lib/pruning.mjs'
import { findGit, findShell } from './lib/programs.mjs'
import { leftOut } from './lib/te/events.mjs'

const READ_MAX = 4 * 1024 * 1024

export function fromBase64(base64: string) {
  return (Uint8Array as unknown as { fromBase64(text: string): Uint8Array }).fromBase64(base64)
}

export async function bytesFrom($: EngineInterface, path: string, start: number, size: number) {
  const parts: Uint8Array[] = []
  for (let at = start; at < size; at += READ_MAX) parts.push(fromBase64((await $.fs.read(path, { as: 'bytes', offset: at, length: Math.min(READ_MAX, size - at) })).base64))
  const all = new Uint8Array(size - start)
  parts.reduce((at, part) => (all.set(part, at), at + part.length), 0)
  return all
}

// Hosts that last gave no answer. Some networks swallow a request without refusing it, so such a host gets less time until it answers again.
const silent = new Set<string>()
const SILENT_MS = 2_000

// Asks web services for JSON or text, by POST where there is a body, until `longestMs` from now. A host that has given no answer is not asked for the rest.
export function asker($: EngineInterface, timeoutMs: number, longestMs: number) {
  const until = Date.now() + longestMs
  const answered = new Set<string>()
  const lost = new Set<string>()
  const ask = async (url: string, body?: unknown) => {
    const host = url.split('/')[2]!
    const left = Math.min(silent.has(host) ? SILENT_MS : timeoutMs, until - Date.now())
    if (left <= 0 || lost.has(host)) throw new Error(`${host} gave no answer in time`)
    const init = { timeoutMs: left, ...(body !== undefined && { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }) }
    const reply = await $.http.fetch(url, init).catch(error => {
      if (!answered.has(host)) {
        lost.add(host)
        silent.add(host)
      }
      throw error
    })
    answered.add(host)
    lost.delete(host)
    silent.delete(host)
    return reply
  }
  return {
    json: async (url: string, body?: unknown) => {
      const { status, ok, text } = await ask(url, body)
      return { status, body: ok ? JSON.parse(text) : undefined }
    },
    text: async (url: string) => {
      const { status, ok, text } = await ask(url)
      return { status, body: ok ? text : undefined }
    },
  }
}

async function tail($: EngineInterface, path: string, max: number) {
  const { size } = await $.fs.stat(path)
  return lastBytes(size, max, start => bytesFrom($, path, start, size))
}

async function readFrom($: EngineInterface, path: string, from: number, max: number) {
  // Past a known byte most reads end short of `max`, at the file's end, which spares the stat. An empty one may mean a shorter file took its place.
  if (from > 0 && max <= READ_MAX) {
    const { base64 } = await $.fs.read(path, { as: 'bytes', offset: from, length: max }).catch(() => ({ base64: '' }))
    const read = fromBase64(base64)
    if (read.length > 0 && read.length < max) return linesPast(from + read.length, from, max, async () => read)
  }
  const { size } = await $.fs.stat(path)
  return linesPast(size, from, max, start => bytesFrom($, path, start, size))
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

// Another process reads the file whole or the one before. Windows refuses the rename while one has it open, so it is tried for up to a second.
// `check` runs right before each try and stops the replacement by throwing. A file mounted by itself into a container takes no
// rename at all: with `orInPlace` it is written where it is, which a full disk, having failed at the copy, never reaches.
let copies = 0
export async function replace($: EngineInterface, path: string, text: string, check: () => Promise<void> = async () => undefined, orInPlace = false) {
  const temp = `${path}.${Date.now()}.${copies++}.${Math.random().toString(36).slice(2, 8)}.tmp`
  const end = Date.now() + 1000
  try {
    await $.fs.write(temp, text)
    for (let tries = 1; ; tries++) {
      await check()
      try {
        return await $.fs.rename(temp, path)
      } catch (error) {
        if (Date.now() <= end) await new Promise(done => setTimeout(done, Math.min(tries * 2, 20)))
        else if (orInPlace) break
        else throw error
      }
    }
    await $.fs.write(path, text)
    await $.fs.remove(temp).catch(() => undefined)
  } catch (error) {
    await $.fs.remove(temp).catch(() => undefined)
    throw error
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
// Where a program is is looked up once per load; a lookup that failed is tried again, one that found nothing is not.
let shell: Promise<string | undefined> | undefined
function sh($: EngineInterface) {
  const read = (shell ??= placesOfPrograms($).then(findShell))
  return read.catch(error => {
    if (shell === read) shell = undefined
    throw error
  })
}
let gitPath: Promise<string | undefined> | undefined
function findGitPath($: EngineInterface) {
  const read = (gitPath ??= placesOfPrograms($).then(findGit))
  return read.catch(error => {
    if (gitPath === read) gitPath = undefined
    throw error
  })
}
async function git($: EngineInterface, args: string[], timeoutMs: number) {
  const program = await findGitPath($)
  if (!program) return
  const { exitCode, stdout } = await $.process.run([program, ...args], { timeoutMs })
  return { status: exitCode, stdout }
}

// A wait outside the hook: the engine stops a hook's budget clock while a `$` call runs, but not through `$.clock.sleep`.
// False when no shell runs it.
export async function shellWait($: EngineInterface, script: string, args: string[], timeoutMs: number) {
  const program = await sh($).catch(() => undefined)
  if (!program) return false
  return $.process.run([program, '-c', script, 'sh', ...args], { timeoutMs }).then(
    () => true,
    () => false,
  )
}

// The shell ends at once and leaves its command running. One that kept the shell's output open would hold `$.process.run` until it ends.
const DETACHED = 'trap "" HUP; log=$1; shift; "$@" >>"$log" 2>&1 </dev/null &'
// The same, its log ended with `exit <code>`.
export const DETACHED_TOLD = 'trap "" HUP; log=$1; shift; { "$@"; echo "exit $?"; } >>"$log" 2>&1 </dev/null &'
export async function startDetached($: EngineInterface, log: string, argv: string[], script = DETACHED) {
  const shell = await sh($)
  if (!shell) throw new Error(`no sh found to start ${argv[0]}`)
  await $.process.run([shell, '-c', script, 'sh', log, ...argv], { timeoutMs: 10_000 })
}

// What `te` prints for a command the person typed. `toolprune refresh-catalog` starts a `claude -p` of its own.
export async function askTe($: EngineInterface, args: string[]) {
  const shell = await sh($)
  if (!shell) throw new Error('no sh found to run te')
  const [cwd, env] = await Promise.all([$.session.cwd(), $.process.hookEnv()])
  const { exitCode, stdout, stderr } = await $.process.run([shell, under($.plugin.root, 'te', 'scripts', 'te'), '--host', 'claude', '--cwd', cwd, ...args], { timeoutMs: 180_000, env })
  const text = [stdout, stderr].map(part => part.trim()).filter(Boolean).join('\n')
  if (!text && exitCode !== 0) throw new Error(`te ${args[0]} exited ${exitCode}`)
  return text
}

// Writes the file that says when a job last ran, as this session takes the job. False where another took it since `seen`, the file's stat
// from before the check, or undefined where there was no file.
export async function takes($: EngineInterface, path: string, seen: { version?: number } | undefined, text = '') {
  if (seen && seen.version === undefined) return $.fs.write(path, text).then(() => true)
  return (await $.fs.write(path, text, { ifVersion: seen?.version ?? 0 })).isSet
}

// What a hook left to do after its answer; a Python run and the next event's hook commands read it, so both wait for it.
let saving: Promise<unknown> = Promise.resolve()
export const saved = () => saving

// The settings' own deny rules.
function deniedIn($: EngineInterface) {
  return $.settings.read({ key: 'permissions' }).then(
    permissions => {
      const deny = (permissions as { deny?: unknown } | undefined)?.deny
      return Array.isArray(deny) ? deny.filter((rule): rule is string => typeof rule === 'string') : []
    },
    () => undefined,
  )
}

async function leftOutOf($: EngineInterface, made: Io) {
  const [session_id, cwd] = await Promise.all([$.session.id(), $.session.cwd()])
  return leftOut({ session_id, cwd }, made).catch(error => {
    report($, 'tool pruning', error)
    return NONE
  })
}

async function autoMemory($: EngineInterface) {
  const read = (key: string) => $.settings.read({ key }).catch(() => undefined)
  const [autoMemoryEnabled, env] = await Promise.all([read('autoMemoryEnabled'), read('env')])
  const set = (env as Record<string, unknown> | undefined)?.CLAUDE_CODE_DISABLE_AUTO_MEMORY
  const disableAutoMemory = set === undefined ? await $.env.get('CLAUDE_CODE_DISABLE_AUTO_MEMORY').catch(() => undefined) : String(set)
  return { autoMemoryEnabled, disableAutoMemory }
}
export async function autoMemoryOn($: EngineInterface) {
  return isAutoMemoryOn(await autoMemory($))
}

// One event's io: its environment is read once.
export function io($: EngineInterface): Io {
  const root = $.plugin.root
  const env = () => $.process.hookEnv()
  const teArgv = async (args: string[], cwd: string) => {
    const shell = await sh($).catch(() => undefined)
    if (!shell) throw new Error('no sh found to run te')
    return [shell, under(root, 'te', 'scripts', 'te'), ...args, '--host', 'claude', '--cwd', cwd]
  }
  const made: Io = {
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
    // On its own timer: a hook's time is short, and `later` holds up the next save until its work ends.
    apart: async work => {
      $.clock.after(0, () => work().then(() => undefined, error => report($, 'beside the answer', error)))
    },
    complete: async ({ prompt, model, effort }) => {
      const reply = await $.model.complete({ prompt, model, maxTokens: 4000, timeoutMs: 180_000, ...(effort && { effort }) })
      if (!reply.isAnswered) throw new Error([reply.reason, 'error' in reply && reply.error, 'status' in reply && reply.status].filter(Boolean).join(' '))
      return { text: reply.text, usage: { ...reply.usage } }
    },
    remove: path => $.fs.remove(path).catch(() => undefined),
    replace: (path, text) => replace($, path, text),
    realPath: path => $.fs.stat(path, { resolve: true }).then(stat => stat.realPath, () => undefined),
    git: (args, ms) => git($, args, ms).catch(() => undefined),
    isWindows: async () => (await $.session.info()).platform === 'windows',
    isMac: async () => (await $.session.info()).platform === 'macos',
    isCompacting,
    claim: async path => {
      if (claimed.has(path)) return false
      claimed.add(path)
      return $.fs.write(path, '', { ifVersion: 0 }).then(({ isSet }) => isSet, () => true)
    },
    create: async path => (await $.fs.write(path, '', { ifVersion: 0 })).isSet,
    mtime: path => $.fs.stat(path).then(stat => stat.mtimeMs, () => undefined),
    deniedTools: async () => {
      const denied = await deniedIn($)
      const { hidden } = await leftOutOf($, made)
      return denied || hidden.size > 0 ? [...(denied ?? []), ...hidden] : undefined
    },
    toolNames: async () => {
      const [tools, { hidden }] = await Promise.all([$.tool.list(), leftOutOf($, made)])
      return tools.map(tool => tool.name).filter(name => !hidden.has(name))
    },
    hasToolSearch: () => $.tool.list().then(tools => tools.length === 0 || tools.some(tool => tool.name === 'ToolSearch'), () => true),
    keptDays: () => $.settings.read({ key: 'cleanupPeriodDays' }).then(days => (typeof days === 'number' ? days : undefined), () => undefined),
    memoryOn: async () => {
      const [agent, settings] = await Promise.all([$.settings.read({ key: 'agent' }).catch(() => undefined), autoMemory($)])
      return slimMemory({ agent, ...settings })
    },
    memoryDirectory: async () => {
      const dir = await $.settings.read({ key: 'autoMemoryDirectory' }).catch(() => undefined)
      if (typeof dir !== 'string' || !dir.trim()) return undefined
      const home = /^~[\\/]/.test(dir) ? (await placesOf($)).home : undefined
      return home ? under(home, dir.slice(2)) : dir
    },
    wait: ms => new Promise(done => setTimeout(done, ms)),
    report: (where, error, isCheck) => report($, where, error, isCheck),
    stateRoot: () => stateRoot($),
    claudeDir: () => configDir($),
    switchesFile: () => switchesFile($),
    languageFile: () => languageFile($),
    ask: (question, header, options) => $.ui.ask(question, { header, options }),
    agents: () => $.agent.list().catch(() => []),
    pluginRoot: root,
    te: {
      home: () => teHome($),
      env: () => teEnv($),
      run: async (args, cwd, stdin = '') => {
        await saving
        const { exitCode, stdout, stderr } = await $.process.run(await teArgv(args, cwd), { stdin, timeoutMs: 20_000, env: await env() })
        if (exitCode !== 0) throw new Error(`te ${args[0]} exited ${exitCode}: ${stderr.trim().slice(-500)}`)
        return stdout
      },
      start: async (args, cwd, log) => {
        const argv = await teArgv(args, cwd)
        const { temp } = await placesOf($)
        const neutral = isAbsolute(temp) ? temp : undefined
        const init = { timeoutMs: 10_000, env: await env(), ...(neutral && { cwd: neutral }) }
        // Claude Code starts the shell before it takes the hook's answer, and the shell outlives it. Waiting for the exit held up a session's end by about 0.1 s on Windows.
        void $.process.run([argv[0], '-c', DETACHED, 'sh', log, ...argv], init).catch(error => report($, `te ${args[0]}`, error))
      },
    },
  }
  return made
}
