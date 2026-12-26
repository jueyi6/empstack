import type { EngineInterface } from 'claude-code'

import { placesOf, readOr, stateRoot } from './config'
import { DETACHED_TOLD, startDetached, takes } from './io'
import { engineIn, failureIn, isDue, isUpdated } from './lib/cli-update.mjs'
import { under } from './lib/paths.mjs'

// The program that `claude update` updates, undefined where no update runs.
async function updated($: EngineInterface) {
  const entrypoint = await $.env.get('CLAUDE_CODE_ENTRYPOINT')
  const { env: places, home } = await placesOf($)
  const folder = places.CLAUDE_CONFIG_DIR || home
  if (entrypoint !== 'claude-desktop' || !home || !folder) return
  const [config, settingsEnv, updates, traffic, { platform }] = await Promise.all([
    $.fs.read(under(folder, '.claude.json')).then((text: string) => JSON.parse(text), () => undefined),
    $.settings.read({ key: 'env' }).catch(() => undefined),
    $.env.get('DISABLE_UPDATES'),
    $.env.get('CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC'),
    $.session.info(),
  ])
  const env = { DISABLE_UPDATES: updates, CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: traffic }
  if (!isUpdated({ entrypoint, config, settingsEnv: settingsEnv as Record<string, unknown> | undefined, env })) return
  // Where a native install puts it.
  const program = under(home, '.local', 'bin', platform === 'windows' ? 'claude.exe' : 'claude')
  return (await $.fs.exists(program).catch(() => false)) ? program : undefined
}

// Starts `claude update` and leaves it running. Its log holds the last try, whose time is the log's.
export async function updateCli($: EngineInterface) {
  const program = await updated($)
  if (program === undefined) return
  const log = under(await stateRoot($), 'cli-update.log')
  const version = under(await stateRoot($), 'cli-update.version')
  const engine = engineIn(await $.env.get('AI_AGENT'))
  const last = await $.fs.stat(log).catch(() => undefined)
  // Read after the log's stat and written before the log is taken, so of two sessions at once one starts the update.
  const tried = await $.fs.read(version).then((text: string) => text.trim(), () => undefined)
  if (!isDue({ last: last?.mtimeMs, now: await $.clock.now(), engine, tried })) return
  if (engine) await $.fs.write(version, engine)
  if (!(await takes($, log, last))) return
  await startDetached($, log, [program, 'update'], DETACHED_TOLD).catch(error => $.fs.write(log, `${error instanceof Error ? error.message : String(error)}\nexit 1\n`))
}

// Why the last update failed, for its row in the sidebar, while updates run at all. Resolves whether that changed.
export let updateFailure: string | undefined
export async function readUpdate($: EngineInterface, isOn: boolean) {
  const before = updateFailure
  const failure = isOn ? failureIn(await readOr($, under(await stateRoot($), 'cli-update.log'))) : undefined
  updateFailure = failure !== undefined && (await updated($)) !== undefined ? failure : undefined
  return updateFailure !== before
}
