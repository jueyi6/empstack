import type { EngineInterface } from 'claude-code'

import { placesOf, stateRoot } from './config'
import { startDetached, takes } from './io'
import { isDue } from './lib/cli-update.mjs'
import { under } from './lib/paths.mjs'

// Starts `claude update` and leaves it running. Its log holds the last try, whose time is the log's.
export async function updateCli($: EngineInterface) {
  const entrypoint = await $.env.get('CLAUDE_CODE_ENTRYPOINT')
  const { env: places, home } = await placesOf($)
  const folder = places.CLAUDE_CONFIG_DIR || home
  if (entrypoint !== 'claude-desktop' || !home || !folder) return
  const log = under(await stateRoot($), 'cli-update.log')
  const [config, settingsEnv, updates, traffic, last, { platform }] = await Promise.all([
    $.fs.read(under(folder, '.claude.json')).then((text: string) => JSON.parse(text), () => undefined),
    $.settings.read({ key: 'env' }).catch(() => undefined),
    $.env.get('DISABLE_UPDATES'),
    $.env.get('CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC'),
    $.fs.stat(log).catch(() => undefined),
    $.session.info(),
  ])
  const env = { DISABLE_UPDATES: updates, CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: traffic }
  if (!isDue({ entrypoint, config, settingsEnv: settingsEnv as Record<string, unknown> | undefined, env, last: last?.mtimeMs, now: await $.clock.now() })) return
  // Where a native install puts it.
  const program = under(home, '.local', 'bin', platform === 'windows' ? 'claude.exe' : 'claude')
  if (!(await $.fs.exists(program).catch(() => false))) return
  if (!(await takes($, log, last))) return
  await startDetached($, log, [program, 'update'])
}
