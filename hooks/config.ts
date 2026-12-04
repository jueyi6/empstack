import type { EngineInterface } from 'claude-code'

export const under = (base: string, ...parts: string[]) => (base.includes('\\') ? [base, ...parts].join('\\') : [base, ...parts].join('/'))

// Claude Code's config folder as hooks/lib/home.mjs finds it. session.info's configRoot is the project's settings folder, not this one.
export async function configDir($: EngineInterface) {
  const [set, profile, home, info] = await Promise.all([$.env.get('CLAUDE_CONFIG_DIR'), $.env.get('USERPROFILE'), $.env.get('HOME'), $.session.info()])
  if (set) return set
  const base = info.platform === 'windows' ? profile || home : home || profile
  if (!base) report($, 'config folder', new Error('none of CLAUDE_CONFIG_DIR, USERPROFILE and HOME is set'))
  return base ? `${base}/.claude` : undefined
}

export async function stateRoot($: EngineInterface) {
  const set = await $.env.get('EMPSTACK_STATE_DIR')
  if (set) return set
  const data = (await $.process.hookEnv().catch(() => undefined))?.CLAUDE_PLUGIN_DATA
  if (data) return data
  const temp = (await $.env.get('TMPDIR')) || (await $.env.get('TEMP')) || (await $.env.get('TMP')) || '/tmp'
  return under(temp, 'empstack')
}

export function report($: EngineInterface, where: string, error: unknown) {
  void (async () => {
    if ((await $.env.get('EMPSTACK_DEBUG')) !== '1') return
    const file = under(await stateRoot($), 'hook-errors.log')
    const before = await $.fs.read(file).catch(() => '')
    await $.fs.write(file, `${before}${new Date().toISOString()} ${where}\n${(error as Error)?.stack ?? error}\n\n`)
  })().catch(() => undefined)
}
