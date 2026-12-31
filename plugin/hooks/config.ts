import type { EngineInterface } from 'claude-code'

import * as paths from './lib/paths.mjs'

const valuesOf = async (reads: [string, Promise<string | undefined>][]): Promise<Record<string, string | undefined>> =>
  Object.fromEntries(await Promise.all(reads.map(async ([name, value]) => [name, await value] as const)))

// The engine lets a module read only variables it names; dev/tests/hooks/paths.test.mjs fails on one paths.mjs reads and this misses.
async function readPlaces($: EngineInterface) {
  const env = await valuesOf([
    ['CLAUDE_CONFIG_DIR', $.env.get('CLAUDE_CONFIG_DIR')],
    ['EMPSTACK_SWITCHES_FILE', $.env.get('EMPSTACK_SWITCHES_FILE')],
    ['EMPSTACK_LANGUAGE_FILE', $.env.get('EMPSTACK_LANGUAGE_FILE')],
    ['EMPSTACK_OVERLAY_FILE', $.env.get('EMPSTACK_OVERLAY_FILE')],
    ['EMPSTACK_SECRETS_FILE', $.env.get('EMPSTACK_SECRETS_FILE')],
    ['EMPSTACK_STATE_DIR', $.env.get('EMPSTACK_STATE_DIR')],
    ['TOKENECONOMIZER_HOME', $.env.get('TOKENECONOMIZER_HOME')],
    ['TE_DISABLE', $.env.get('TE_DISABLE')],
    ['TE_SIDECALL', $.env.get('TE_SIDECALL')],
    ['USERPROFILE', $.env.get('USERPROFILE')],
    ['HOME', $.env.get('HOME')],
    ['TMPDIR', $.env.get('TMPDIR')],
    ['TEMP', $.env.get('TEMP')],
    ['TMP', $.env.get('TMP')],
    ['SystemRoot', $.env.get('SystemRoot')],
    ['windir', $.env.get('windir')],
  ])
  const isWindows = (await $.session.info()).platform === 'windows'
  return { env, isWindows, home: paths.homeOf(env, isWindows), temp: paths.tempOf(env, isWindows) }
}

// Read once per load: the variables hold for the process, and every event needs them.
let places: ReturnType<typeof readPlaces> | undefined
export function placesOf($: EngineInterface) {
  places ??= readPlaces($).catch(error => {
    places = undefined
    throw error
  })
  return places
}

// The folder the session started in. A `cd` moves session.cwd.
export async function startDir($: EngineInterface): Promise<string> {
  const env = await $.process.hookEnv().catch(() => undefined)
  return env?.CLAUDE_PROJECT_DIR ?? (await $.session.cwd())
}

// session.info's configRoot is the project's settings folder, not this one.
export async function configDir($: EngineInterface) {
  const { env, home } = await placesOf($)
  const dir = paths.claudeDir(env, home)
  if (!dir) report($, 'config folder', new Error('none of CLAUDE_CONFIG_DIR, USERPROFILE and HOME is set'))
  return dir
}

export async function switchesFile($: EngineInterface) {
  const { env, home } = await placesOf($)
  return paths.switchesFile(env, home)
}

export async function overlayRulesFile($: EngineInterface) {
  const { env, home } = await placesOf($)
  return paths.overlayRulesFile(env, home)
}

export async function secretsFile($: EngineInterface) {
  const { env, home } = await placesOf($)
  return paths.secretsFile(env, home)
}

export async function languageFile($: EngineInterface) {
  const { env, home } = await placesOf($)
  return paths.languageFile(env, home)
}

export async function teHome($: EngineInterface) {
  const { env, home } = await placesOf($)
  return paths.activeTeHome(env, home)
}

// What isHeadless asks. Claude Code gives the first to its hooks alone.
export async function attendance($: EngineInterface) {
  return valuesOf([
    ['CLAUDE_CODE_SESSION_ATTENDED', $.process.hookEnv().then(env => env.CLAUDE_CODE_SESSION_ATTENDED, () => undefined)],
    ['CLAUDE_CODE_ENTRYPOINT', $.env.get('CLAUDE_CODE_ENTRYPOINT')],
  ])
}

// TokenEconomizer's settings. dev/tests/hooks/paths.test.mjs fails on one lib/te/config.mjs names and this misses.
export async function teEnv($: EngineInterface) {
  const [settings, attended] = await Promise.all([valuesOf([
    ['TE_MODE', $.env.get('TE_MODE')],
    ['TE_SHADOW', $.env.get('TE_SHADOW')],
    ['TE_LOCAL_MODEL', $.env.get('TE_LOCAL_MODEL')],
    ['TE_LOCAL_ROLES', $.env.get('TE_LOCAL_ROLES')],
    ['TE_INJECT', $.env.get('TE_INJECT')],
    ['TE_UNTOOL', $.env.get('TE_UNTOOL')],
    ['TE_SPIRAL', $.env.get('TE_SPIRAL')],
    ['TE_SPIRAL_AGGR', $.env.get('TE_SPIRAL_AGGR')],
    ['TE_SPIRAL_NUDGES', $.env.get('TE_SPIRAL_NUDGES')],
    ['TE_MICROSKILLS', $.env.get('TE_MICROSKILLS')],
    ['TE_TOOLPRUNE', $.env.get('TE_TOOLPRUNE')],
    ['TE_TOOL_ROLES', $.env.get('TE_TOOL_ROLES')],
    ['TE_LOOPGUARD', $.env.get('TE_LOOPGUARD')],
    ['TE_LOOPGUARD_AGGR', $.env.get('TE_LOOPGUARD_AGGR')],
    ['TE_LOOPGUARD_NUDGES', $.env.get('TE_LOOPGUARD_NUDGES')],
    ['TE_REPOMAP', $.env.get('TE_REPOMAP')],
    ['TE_SPIRAL_THRESHOLDS', $.env.get('TE_SPIRAL_THRESHOLDS')],
    ['TE_LOOPGUARD_THRESHOLDS', $.env.get('TE_LOOPGUARD_THRESHOLDS')],
    ['TE_LOOPGUARD_SINGLE_PASS', $.env.get('TE_LOOPGUARD_SINGLE_PASS')],
    ['TE_PAID_MODEL', $.env.get('TE_PAID_MODEL')],
    ['TE_CLAUDE_PAID_MODEL', $.env.get('TE_CLAUDE_PAID_MODEL')],
    ['TE_CLAUDE_PAID_EFFORT', $.env.get('TE_CLAUDE_PAID_EFFORT')],
    ['TOKENECONOMIZER_REPO', $.env.get('TOKENECONOMIZER_REPO')],
    ['GIT_CEILING_DIRECTORIES', $.env.get('GIT_CEILING_DIRECTORIES')],
    ['HOME', $.env.get('HOME')],
    ['USERPROFILE', $.env.get('USERPROFILE')],
  ]), attendance($)])
  return { ...settings, ...attended }
}

// Only hooks get CLAUDE_PLUGIN_DATA. Without it (hookEnv failed, or this is no hook) the folder is the temporary one, which is no answer to keep.
async function readStateRoot($: EngineInterface) {
  const [{ env, temp }, hookEnv] = await Promise.all([placesOf($), $.process.hookEnv().catch(() => undefined)])
  const data = hookEnv?.CLAUDE_PLUGIN_DATA
  return { path: paths.stateRoot({ ...env, CLAUDE_PLUGIN_DATA: data }, temp), isSettled: Boolean(data || env.EMPSTACK_STATE_DIR) }
}

let root: Promise<{ path: string; isSettled: boolean }> | undefined
export async function stateRoot($: EngineInterface) {
  const read = (root ??= readStateRoot($))
  const forget = () => root === read && (root = undefined)
  const found = await read.catch(error => {
    forget()
    throw error
  })
  if (!found.isSettled) forget()
  return found.path
}

// The folder that is there again at the next session. An error where it is not known.
export async function lastingRoot($: EngineInterface) {
  const { path, isSettled } = await readStateRoot($)
  if (!isSettled) throw new Error("empstack's data folder is not known")
  return path
}

const LOG_CHARS = 64 * 1024
let logging: Promise<unknown> = Promise.resolve()
// A check that fails is skipped and the work goes on, so the person is told, once a session.
let isTold = false

// Logs a swallowed failure; `isCheck` marks one that turned a check off.
export function report($: EngineInterface, where: string, error: unknown, isCheck = false) {
  const written = logging.then(async () => {
    const file = paths.under(await stateRoot($), 'hook-errors.log')
    const before = await $.fs.read(file).catch(() => '')
    await $.fs.write(file, `${before.slice(-LOG_CHARS)}${new Date().toISOString()} ${where}\n${(error as Error)?.stack ?? error}\n\n`)
    return file
  })
  // One after the other: two at once would each write over the other's entry.
  logging = written.catch(() => undefined)
  void written
    .catch(() => (error as Error)?.message ?? String(error))
    .then(why => {
      if (!isCheck || isTold) return
      isTold = true
      $.ui.toast(`empstack skipped a check that failed (${where}). Why: ${why}`)
    })
    .catch(() => undefined)
}

// Opens a file in the person's own program for it. On Windows the engine starts a program only by its absolute path.
export async function openFile($: EngineInterface, path: string) {
  const [{ env }, { platform }] = await Promise.all([placesOf($), $.session.info()])
  const argv = platform === 'windows' ? [`${env.SystemRoot || env.windir || 'C:\\Windows'}\\explorer.exe`, path.replace(/\//g, '\\')] : platform === 'macos' ? ['open', '-t', path] : ['xdg-open', path]
  $.ui.toast(path)
  await $.process.run(argv, { timeoutMs: 10_000 })
}

// undefined when there is none, null when it is there and cannot be read, which is logged.
export async function textOf($: EngineInterface, path: string): Promise<string | undefined | null> {
  try {
    return await $.fs.read(path)
  } catch (error) {
    if (!(await $.fs.exists(path).catch(() => true))) return undefined
    report($, `read ${path}`, error)
    return null
  }
}

// For a file whose failed read counts as none.
export async function readOr($: EngineInterface, path: string | undefined) {
  return path === undefined ? undefined : ((await textOf($, path)) ?? undefined)
}
