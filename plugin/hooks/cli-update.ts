import type { EngineInterface } from 'claude-code'

import { placesOf, readOr, stateRoot } from './config'
import { DETACHED_TOLD, startDetached, takes } from './io'
import { engineIn, failureIn, isDue } from './lib/cli-update.mjs'
import { under } from './lib/paths.mjs'

// Starts `claude update` and leaves it running. Its log holds the last try, whose time is the log's.
export async function updateCli($: EngineInterface) {
  const entrypoint = await $.env.get('CLAUDE_CODE_ENTRYPOINT')
  const { env: places, home } = await placesOf($)
  const folder = places.CLAUDE_CONFIG_DIR || home
  if (entrypoint !== 'claude-desktop' || !home || !folder) return
  const log = under(await stateRoot($), 'cli-update.log')
  const version = under(await stateRoot($), 'cli-update.version')
  const engine = engineIn(await $.env.get('AI_AGENT'))
  const [config, settingsEnv, updates, traffic, last, { platform }] = await Promise.all([
    $.fs.read(under(folder, '.claude.json')).then((text: string) => JSON.parse(text), () => undefined),
    $.settings.read({ key: 'env' }).catch(() => undefined),
    $.env.get('DISABLE_UPDATES'),
    $.env.get('CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC'),
    $.fs.stat(log).catch(() => undefined),
    $.session.info(),
  ])
  // Read after the log's stat and written before the log is taken, so of two sessions at once one starts the update.
  const tried = await $.fs.read(version).then((text: string) => text.trim(), () => undefined)
  const env = { DISABLE_UPDATES: updates, CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: traffic }
  if (!isDue({ entrypoint, config, settingsEnv: settingsEnv as Record<string, unknown> | undefined, env, last: last?.mtimeMs, now: await $.clock.now(), engine, tried })) return
  // Where a native install puts it.
  const program = under(home, '.local', 'bin', platform === 'windows' ? 'claude.exe' : 'claude')
  if (!(await $.fs.exists(program).catch(() => false))) return
  if (engine) await $.fs.write(version, engine)
  if (!(await takes($, log, last))) return
  await startDetached($, log, [program, 'update'], DETACHED_TOLD).catch(error => $.fs.write(log, `${error instanceof Error ? error.message : String(error)}\nexit 1\n`))
}

// Why the last update failed, for its row in the sidebar. Resolves whether that changed.
export let updateFailure: string | undefined
export async function readUpdate($: EngineInterface, isOn: boolean) {
  const before = updateFailure
  const isInApp = isOn && (await $.env.get('CLAUDE_CODE_ENTRYPOINT')) === 'claude-desktop'
  updateFailure = isInApp ? failureIn(await readOr($, under(await stateRoot($), 'cli-update.log'))) : undefined
  return updateFailure !== before
}
