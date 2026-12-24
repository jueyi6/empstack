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
  return { env, home: paths.homeOf(env, isWindows), temp: paths.tempOf(env, isWindows) }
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

export async function languageFile($: EngineInterface) {
  const { env, home } = await placesOf($)
  return paths.languageFile(env, home)
}

export async function teHome($: EngineInterface) {
  const { env, home } = await placesOf($)
  return paths.activeTeHome(env, home)
}

// TokenEconomizer's settings. dev/tests/hooks/paths.test.mjs fails on one lib/te/config.mjs names and this misses.
export async function teEnv($: EngineInterface) {
  return valuesOf([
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
    ['TOKENECONOMIZER_REPO', $.env.get('TOKENECONOMIZER_REPO')],
    ['GIT_CEILING_DIRECTORIES', $.env.get('GIT_CEILING_DIRECTORIES')],
    ['HOME', $.env.get('HOME')],
    ['USERPROFILE', $.env.get('USERPROFILE')],
    // Claude Code gives it to its hooks alone.
    ['CLAUDE_CODE_SESSION_ATTENDED', $.process.hookEnv().then(env => env.CLAUDE_CODE_SESSION_ATTENDED, () => undefined)],
    ['CLAUDE_CODE_ENTRYPOINT', $.env.get('CLAUDE_CODE_ENTRYPOINT')],
  ])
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

export function report($: EngineInterface, where: string, error: unknown) {
  void (async () => {
    if ((await $.env.get('EMPSTACK_DEBUG')) !== '1') return
    const file = paths.under(await stateRoot($), 'hook-errors.log')
    const before = await $.fs.read(file).catch(() => '')
    await $.fs.write(file, `${before}${new Date().toISOString()} ${where}\n${(error as Error)?.stack ?? error}\n\n`)
  })().catch(() => undefined)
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

// A file as read, and the version it stood at just before: 0 where there was none, undefined where the engine gives none.
export type Held = { path: string; version: number | undefined; text: string | undefined | null }

// `ifVersion` follows no link, so a linked file is written where it lands.
async function standing($: EngineInterface, path: string): Promise<Omit<Held, 'text'>> {
  const stat = await $.fs.stat(path, { resolve: true }).catch(() => undefined)
  if (!stat) return { path, version: 0 }
  if (!stat.isLink) return { path, version: stat.version }
  const real = stat.realPath === undefined ? undefined : await $.fs.stat(stat.realPath).catch(() => undefined)
  return { path: stat.realPath ?? path, version: real?.version }
}

export async function heldAt($: EngineInterface, path: string): Promise<Held> {
  const at = await standing($, path)
  return { ...at, text: await textOf($, path) }
}

// The file as saved, or undefined where another session changed it since `file` was read, and nothing is written.
export async function save($: EngineInterface, file: Held, text: string): Promise<Held | undefined> {
  if (file.version === undefined) {
    await $.fs.write(file.path, text)
    return { ...file, text }
  }
  const { isSet, version } = await $.fs.write(file.path, text, { ifVersion: file.version })
  return isSet ? { ...file, version, text } : undefined
}

// Reads, changes and saves anew each time another session got in between; `attempt` says whether its saves landed.
export async function untilSaved(path: string, attempt: () => Promise<boolean>) {
  for (let tries = 0; tries < 5; tries++) if (await attempt()) return
  throw new Error(`${path} keeps changing`)
}
