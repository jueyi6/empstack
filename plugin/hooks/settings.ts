// The Claude Code settings the sidebar shows and sets: what they hold now, and a change to settings.json.
import type { EngineInterface } from 'claude-code'

import { textOf } from './config'
import { format } from './lib/mcp-idle.mjs'
import { failed, textOf as answerOf } from './raise'
import { IDLE_MIN_TOKENS, compactionOf } from './panel'
import type { CacheTtl, Compaction, KeptDays, Suggestions } from './panel'
import { put } from './shared-files'
import { changeFiles, configs, settingsPath } from './switches'

// Claude Code's prompt cache time, read at session start and at every prompt. Unset, a session gets 1h and subagents 5m (1h with ENABLE_PROMPT_CACHING_1H).
export let cacheTtl: CacheTtl = { main: '1h', sub: '5m' }
// Days Claude Code keeps this computer's transcripts (cleanupPeriodDays; unset, 30). One the desktop app started or last continued stays until it is
// also past desktopSessionCleanupPeriodDays (unset or 0, no limit), which no project's file can set.
const APP_DAYS = 'desktopSessionCleanupPeriodDays'
export let keptDays: KeptDays = { cleanupPeriodDays: 30, [APP_DAYS]: 0 }
export async function readKeptDays($: EngineInterface): Promise<boolean> {
  const [all, ...app]: unknown[] = await Promise.all([
    $.settings.read({ key: 'cleanupPeriodDays' }).catch(() => undefined),
    ...(['policy', 'flag', 'user'] as const).map(source => $.settings.read({ source, key: APP_DAYS }).catch(() => undefined)),
  ])
  const before = JSON.stringify(keptDays)
  keptDays = { cleanupPeriodDays: typeof all === 'number' ? all : 30, [APP_DAYS]: app.find(days => typeof days === 'number') ?? 0 }
  return JSON.stringify(keptDays) !== before
}
// Claude Code's guess at the next prompt, one more request after each reply; unset, on. An env var outranks the setting, as for the cache time.
const SUGGESTION_ENV = 'CLAUDE_CODE_ENABLE_PROMPT_SUGGESTION'
export let suggestions: Suggestions = { isOn: true }
export async function readSuggestions($: EngineInterface): Promise<boolean> {
  const [setting, shell, block] = await Promise.all([
    $.settings.read({ key: 'promptSuggestionEnabled' }).catch(() => undefined),
    $.env.get('CLAUDE_CODE_ENABLE_PROMPT_SUGGESTION'),
    $.settings.read({ key: 'env' }).catch(() => undefined) as Promise<Record<string, unknown> | undefined>,
  ])
  const inFile = block?.[SUGGESTION_ENV]
  const env = String(inFile ?? shell ?? '').trim().toLowerCase()
  const before = JSON.stringify(suggestions)
  suggestions = { isOn: env === '' ? setting !== false : !['0', 'false', 'no', 'off'].includes(env), ...(env !== '' && inFile === undefined && { isEnvSet: true }) }
  return JSON.stringify(suggestions) !== before
}
// Whether the desktop app archives a session once its PR merges or closes; undefined outside the app. The app keeps it with the person's account, so it is read and set by the app's own tools.
const ARCHIVE = 'auto_archive_on_pr_close'
export let archives: boolean | undefined
export async function readArchives($: EngineInterface): Promise<boolean> {
  if ((await $.env.get('CLAUDE_CODE_ENTRYPOINT')) !== 'claude-desktop') return false
  const before = archives
  const out = await $.tool.call({ tool: 'mcp__ccd_settings__get_settings' } as never)
  const { settings } = failed(out) ? {} : (JSON.parse(answerOf(out)) as { settings?: { key: string; value: unknown }[] })
  const value = settings?.find(({ key }) => key === ARCHIVE)?.value
  if (typeof value === 'boolean') archives = value
  return archives !== before
}
export async function setArchives($: EngineInterface, isOn: boolean) {
  const out = await $.tool.call({ tool: 'mcp__ccd_settings__set_setting', key: ARCHIVE, value: isOn } as never)
  await readArchives($)
  return archives === isOn ? undefined : ((out as { deny?: string }).deny ?? answerOf(out)).slice(0, 200)
}
export async function readCacheTtl($: EngineInterface): Promise<boolean> {
  const [force, one, main, sub, mainSet, subSet, block] = await Promise.all([
    $.env.get('FORCE_PROMPT_CACHING_5M'),
    $.env.get('ENABLE_PROMPT_CACHING_1H'),
    $.env.get('CLAUDE_CODE_PROMPT_CACHE_TTL'),
    $.env.get('CLAUDE_CODE_SUBAGENT_PROMPT_CACHE_TTL'),
    $.settings.read({ key: 'promptCacheTtl' }).catch(() => undefined),
    $.settings.read({ key: 'subagentPromptCacheTtl' }).catch(() => undefined),
    $.settings.read({ key: 'env' }).catch(() => undefined) as Promise<Record<string, unknown> | undefined>,
  ])
  const valid = (value: unknown) => (value === '5m' || value === '1h' ? value : undefined)
  // An env var that settings.json's env block holds is edited there; one from the shell cannot be.
  const inFile = (name: string) => block !== undefined && block !== null && name in block
  const before = JSON.stringify(cacheTtl)
  cacheTtl = force
    ? { main: '5m', sub: '5m', isMainSet: true, isSubSet: true }
    : {
        main: valid(block?.CLAUDE_CODE_PROMPT_CACHE_TTL) ?? valid(main) ?? valid(mainSet) ?? '1h',
        sub: valid(block?.CLAUDE_CODE_SUBAGENT_PROMPT_CACHE_TTL) ?? valid(sub) ?? valid(subSet) ?? (one ? '1h' : '5m'),
        isMainSet: valid(main) !== undefined && !inFile('CLAUDE_CODE_PROMPT_CACHE_TTL'),
        isSubSet: valid(sub) !== undefined && !inFile('CLAUDE_CODE_SUBAGENT_PROMPT_CACHE_TTL'),
      }
  return JSON.stringify(cacheTtl) !== before
}

// Claude Code's auto-compact and idle compaction settings, and the env switches over them; an env var settings.json's env block holds is read there, as for the cache time.
export let compaction: Compaction = compactionOf(undefined, undefined, {})
export async function readCompaction($: EngineInterface): Promise<boolean> {
  const [auto, idle, block, disable, disableAuto, minTokens] = await Promise.all([
    $.settings.read({ key: 'autoCompactEnabled' }).catch(() => undefined),
    $.settings.read({ key: 'idleCompaction' }).catch(() => undefined),
    $.settings.read({ key: 'env' }).catch(() => undefined) as Promise<Record<string, unknown> | undefined>,
    $.env.get('DISABLE_COMPACT'),
    $.env.get('DISABLE_AUTO_COMPACT'),
    $.env.get('CLAUDE_CODE_IDLE_COMPACT_MIN_TOKENS'),
  ])
  const shell: Record<string, unknown> = { DISABLE_COMPACT: disable, DISABLE_AUTO_COMPACT: disableAuto, CLAUDE_CODE_IDLE_COMPACT_MIN_TOKENS: minTokens }
  const env = Object.fromEntries(Object.entries(shell).map(([name, value]) => [name, block?.[name] ?? value]))
  const before = JSON.stringify(compaction)
  const inFile = block !== undefined && block !== null && 'CLAUDE_CODE_IDLE_COMPACT_MIN_TOKENS' in block
  compaction = compactionOf(auto, idle, env, minTokens !== undefined && !inFile)
  return JSON.stringify(compaction) !== before
}

// The settings sources above settings.json, by where a person finds them.
const ABOVE = [
  ['project', '.claude/settings.json'],
  ['local', '.claude/settings.local.json'],
  ['flag', '--settings'],
  ['policy', 'managed settings'],
] as const
const at = (settings: unknown, path: string) =>
  path.split('.').reduce<unknown>((value, key) => (typeof value === 'object' && value !== null ? (value as Record<string, unknown>)[key] : undefined), settings)

// settings.json is Claude Code's own file, so only the keys `change` sets change, in the file's own style.
// Not written, and why, when a source above holds another value at one of `paths` (`env.NAME` reaches into env): it would not take.
async function editSettings($: EngineInterface, paths: string[], change: (settings: Record<string, unknown>) => void): Promise<string | undefined> {
  if (settingsPath === undefined) await configs($)
  return changeFiles($, () => edit($, paths, change))
}

async function edit($: EngineInterface, paths: string[], change: (settings: Record<string, unknown>) => void): Promise<string | undefined> {
  if (settingsPath === undefined) throw new Error('no config folder')
  const [text, above] = await Promise.all([textOf($, settingsPath), Promise.all(ABOVE.map(([source]) => $.settings.read({ source }).catch(() => ({}))))])
  if (text === null) throw new Error('settings.json cannot be read')
  const settings = text === undefined ? {} : (JSON.parse(text.replace(/^\uFEFF/, '')) as Record<string, unknown>)
  change(settings)
  const held = above.findIndex((source, i) => paths.some(path => !(path === APP_DAYS && i < 2) && at(source, path) !== undefined && JSON.stringify(at(source, path)) !== JSON.stringify(at(settings, path))))
  if (held >= 0) return `${ABOVE[held]?.[1]} sets it, and outranks settings.json`
  await put($, settingsPath, text, format(settings, text ?? '{}\n'))
  return undefined
}

export async function setCacheTtl($: EngineInterface, key: 'promptCacheTtl' | 'subagentPromptCacheTtl', value: string) {
  const envName = key === 'promptCacheTtl' ? 'CLAUDE_CODE_PROMPT_CACHE_TTL' : 'CLAUDE_CODE_SUBAGENT_PROMPT_CACHE_TTL'
  const held = await editSettings($, [key, `env.${envName}`], settings => {
    settings[key] = value
    // The env var outranks the setting, so one kept in settings.json's env block moves with it.
    const envBlock = settings.env
    if (typeof envBlock === 'object' && envBlock !== null && envName in envBlock) {
      const kept = { ...(envBlock as Record<string, unknown>) }
      kept[envName] = value
      settings.env = kept
    }
  })
  if (held) return held
  cacheTtl = key === 'promptCacheTtl' ? { ...cacheTtl, main: value } : { ...cacheTtl, sub: value }
  return undefined
}

export async function setCompaction($: EngineInterface, key: 'autoCompactEnabled' | 'idleCompaction', isOn: boolean) {
  // Written even when on: Claude Code also reads an older autoCompactEnabled from ~/.claude.json.
  const held = await editSettings($, [key], settings => {
    settings[key] = isOn
  })
  if (held) return held
  compaction = key === 'autoCompactEnabled' ? { ...compaction, isAutoOn: isOn } : { ...compaction, isIdleOn: isOn }
  return undefined
}

export async function setSuggestions($: EngineInterface, isOn: boolean) {
  const held = await editSettings($, ['promptSuggestionEnabled', `env.${SUGGESTION_ENV}`], settings => {
    settings.promptSuggestionEnabled = isOn
    const block = settings.env
    if (typeof block === 'object' && block !== null && SUGGESTION_ENV in block) settings.env = { ...block, [SUGGESTION_ENV]: String(isOn) }
  })
  if (held) return held
  suggestions = { ...suggestions, isOn }
  return undefined
}

// Auto mode judges every start_session on its own, whatever the switchboard says, and has refused one that `permissions.allow` names. Its own list takes sentences.
// Only a person's press on the switch comes here: an entry on this list loosens a safety check, so nothing adds it at install or at a session's start.
const NESTED_STARTS =
  'Starting a Claude Code session with mcp__ccd_session__start_session is allowed, also from a session that another session started: it opens a visible local session that the user can stop, and its own actions are still reviewed'
// Without this entry a list stands in for Claude Code's own.
const BUILT_IN = '$defaults'
export async function setNestedStarts($: EngineInterface, isAllowed: boolean) {
  if (!isAllowed && settingsPath !== undefined && !(await textOf($, settingsPath))?.includes(NESTED_STARTS)) return undefined
  return editSettings($, [], settings => {
    const { allow, ...others } = (settings.autoMode ?? {}) as Record<string, unknown>
    if (allow !== undefined && !Array.isArray(allow)) throw new Error('autoMode.allow in settings.json is not a list')
    const kept = (allow ?? [BUILT_IN]).filter(entry => entry !== NESTED_STARTS)
    const next = isAllowed ? [...kept, NESTED_STARTS] : kept
    const isPlain = next.length === 1 && next[0] === BUILT_IN
    const autoMode = { ...others, ...(isPlain ? {} : { allow: next }) }
    if (Object.keys(autoMode).length > 0) settings.autoMode = autoMode
    else delete settings.autoMode
  })
}

export async function setKeptDays($: EngineInterface, key: keyof KeptDays, days: number) {
  const held = await editSettings($, [key], settings => {
    settings[key] = days
  })
  if (held) return held
  keptDays = { ...keptDays, [key]: days }
  return undefined
}

export async function setIdleMin($: EngineInterface, name: string, size: number | 'default') {
  const held = await editSettings($, [`env.${name}`], settings => {
    const block = typeof settings.env === 'object' && settings.env !== null ? { ...(settings.env as Record<string, unknown>) } : {}
    // Claude Code reads only digits there: 300k goes in as 300000.
    if (size === 'default') delete block[name]
    else block[name] = String(size)
    if (Object.keys(block).length > 0) settings.env = block
    else delete settings.env
  })
  if (held) return held
  compaction = { ...compaction, minTokens: size === 'default' ? IDLE_MIN_TOKENS : size }
  return undefined
}
