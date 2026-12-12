import type { EngineInterface } from 'claude-code'

import * as paths from './lib/paths.mjs'

// The engine lets a module read only variables it names; dev/tests/hooks/paths.test.mjs fails on one paths.mjs reads and this misses.
export async function placesOf($: EngineInterface) {
  const reads: [string, Promise<string | undefined>][] = [
    ['CLAUDE_CONFIG_DIR', $.env.get('CLAUDE_CONFIG_DIR')],
    ['EMPSTACK_SWITCHES_FILE', $.env.get('EMPSTACK_SWITCHES_FILE')],
    ['EMPSTACK_LANGUAGE_FILE', $.env.get('EMPSTACK_LANGUAGE_FILE')],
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
  ]
  const env = Object.fromEntries(await Promise.all(reads.map(async ([name, value]) => [name, await value] as const)))
  const isWindows = (await $.session.info()).platform === 'windows'
  return { env, home: paths.homeOf(env, isWindows), temp: paths.tempOf(env, isWindows) }
}

// session.info's configRoot is the project's settings folder, not this one.
export async function configDir($: EngineInterface, places = placesOf($)) {
  const { env, home } = await places
  const dir = paths.claudeDir(env, home)
  if (!dir) report($, 'config folder', new Error('none of CLAUDE_CONFIG_DIR, USERPROFILE and HOME is set'))
  return dir
}

export async function switchesFile($: EngineInterface, places = placesOf($)) {
  const { env, home } = await places
  return paths.switchesFile(env, home)
}

export async function languageFile($: EngineInterface, places = placesOf($)) {
  const { env, home } = await places
  return paths.languageFile(env, home)
}

export async function teHome($: EngineInterface, places = placesOf($)) {
  const { env, home } = await places
  return paths.activeTeHome(env, home)
}

// TokenEconomizer's own variables for the settings lib/te-prompt.mjs reads.
export async function teEnv($: EngineInterface) {
  const [loopguard, spiral, toolprune, untool, repomap] = await Promise.all([
    $.env.get('TE_LOOPGUARD'),
    $.env.get('TE_SPIRAL'),
    $.env.get('TE_TOOLPRUNE'),
    $.env.get('TE_UNTOOL'),
    $.env.get('TE_REPOMAP'),
  ])
  return { loopguard, spiral, toolprune, untool, repomap }
}

// Only hooks get CLAUDE_PLUGIN_DATA.
export async function stateRoot($: EngineInterface, places = placesOf($)) {
  const [{ env, temp }, hookEnv] = await Promise.all([places, $.process.hookEnv().catch(() => undefined)])
  return paths.stateRoot({ ...env, CLAUDE_PLUGIN_DATA: hookEnv?.CLAUDE_PLUGIN_DATA }, temp)
}

export function report($: EngineInterface, where: string, error: unknown) {
  void (async () => {
    if ((await $.env.get('EMPSTACK_DEBUG')) !== '1') return
    const file = paths.under(await stateRoot($), 'hook-errors.log')
    const before = await $.fs.read(file).catch(() => '')
    await $.fs.write(file, `${before}${new Date().toISOString()} ${where}\n${(error as Error)?.stack ?? error}\n\n`)
  })().catch(() => undefined)
}
