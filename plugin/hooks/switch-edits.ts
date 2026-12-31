// A value set in the sidebar's Switches, checked and written to the file that holds it. Gives back why when it was not saved.
import type { EngineInterface } from 'claude-code'

import { setSessionAutocompact } from './compaction'
import { syncDesktop, takeDesktopNote } from './desktop-sync'
import { guests } from './guest-models'
import { drawers, offerImages } from './images'
import { windowOf } from './lib/compaction.mjs'
import { withAutocompactLine, withLine, withoutLine } from './lib/hub.mjs'
import { SKILL_CHECK, autocompactValue, checkDays, checkDaysName, isSeat, sizeName } from './lib/switchboard.mjs'
import { MODELS } from './lib/switchboard.mjs'
import type { Company, Model } from './lib/switchboard.mjs'
import { LABELS } from './panel'
import type { SwitchEdit } from './panel'
import { setArchives, setCacheTtl, setCompaction, setIdleMin, setKeptDays, setNestedStarts, setSuggestions } from './settings'
import { registerCopies } from './spawn'
import { board, labels, writeBoard } from './switches'

const NESTED_STARTS_LINE = 'nested sessions start sessions'

async function editBoard($: EngineInterface, change: (text: string) => string) {
  await writeBoard($, change)
  await registerCopies($, true).catch(() => undefined)
}

export async function applyEdit($: EngineInterface, edit: SwitchEdit, value: string): Promise<string | undefined> {
  const typed = value.trim()
  if (edit.kind === 'cache') {
    if (typed !== '5m' && typed !== '1h') return labels.badCache
    return setCacheTtl($, edit.line, typed)
  }
  if (edit.kind === 'compaction') return setCompaction($, edit.line, typed === 'on')
  if (edit.kind === 'archive') return setArchives($, typed === 'on')
  if (edit.kind === 'suggestions') return setSuggestions($, typed === 'on')
  if (edit.kind === 'retention') {
    // Claude Code takes any whole number from 1, for the desktop app's chats from 0; past 2^53 - 1 a number is not held exactly.
    const isApp = edit.line === 'desktopSessionCleanupPeriodDays'
    const days = isApp && Object.values(LABELS).some(words => words.noLimit === typed.toLowerCase()) ? 0 : /^\d+$/.test(typed) ? Number(typed) : -1
    if (!Number.isSafeInteger(days) || days < (isApp ? 0 : 1)) return isApp ? labels.badAppDays : labels.badDays
    return setKeptDays($, isApp ? 'desktopSessionCleanupPeriodDays' : 'cleanupPeriodDays', days)
  }
  const raw = edit.kind !== 'seat' && [labels.defaultSize, ...Object.values(LABELS).map(words => words.defaultSize)].includes(typed) ? 'default' : typed
  if (edit.kind === 'pruningSessions') {
    const count = /^\d+$/.test(typed) ? Number(typed) : 0
    if (count < 1 || count > 200) return labels.badCount
    await editBoard($, text => withLine(text, edit.line, String(count)))
    return undefined
  }
  if (edit.kind === 'checkDays') {
    const days = checkDays(typed)
    if (days === undefined) return labels.badCheckDays
    await editBoard($, text => withLine(text, edit.line, checkDaysName(days)))
    return undefined
  }
  if (edit.kind === 'idleMin') {
    const size = windowOf(raw)
    if (size === undefined) return labels.badSize
    return setIdleMin($, 'CLAUDE_CODE_IDLE_COMPACT_MIN_TOKENS', size)
  }
  if (edit.kind === 'session') {
    if (windowOf(raw) === undefined) return labels.badSize
    return setSessionAutocompact($, raw)
  }
  if (edit.kind === 'autocompact') {
    const size = autocompactValue(raw)
    if (size === undefined) return labels.badAutocompact
    const model = MODELS.find(name => edit.line === `${name} autocompact`)
    if (model) await editBoard($, text => withAutocompactLine(text, model, size))
    else await editBoard($, text => (size === 'auto' ? withoutLine(text, edit.line) : withLine(text, edit.line, sizeName(size))))
    return undefined
  }
  if (edit.kind === 'guest') {
    const model = raw === 'default' ? 'auto' : raw.toLowerCase()
    const known = guests.get(edit.line.split(' ')[0] as Company)?.models ?? []
    if (model !== 'auto' && !known.some(({ id }) => id === model)) return labels.badGuest
    await editBoard($, text => withLine(text, edit.line, model))
    return undefined
  }
  if (edit.kind === 'image') {
    const model = raw === 'default' ? 'auto' : raw.toLowerCase()
    if (model !== 'auto' && model !== 'off' && !drawers().some(({ id }) => id === model)) return labels.badGuest
    await editBoard($, text => withLine(text, edit.line, model))
    await offerImages($)
    return undefined
  }
  if (edit.kind === 'subagent') {
    const size = autocompactValue(raw || 'default')
    if (size === undefined) return labels.badAutocompact
    await editBoard($, text => (size === 'auto' ? withoutLine(text, edit.line) : withLine(text, edit.line, sizeName(size))))
    return undefined
  }
  if (edit.kind === 'seat') {
    if (raw === '' || !raw.split(',').every(isSeat)) return labels.badSeat
    await editBoard($, text => withLine(text, edit.line, raw.toLowerCase()))
    return undefined
  }
  if (edit.kind === 'reader') {
    await editBoard($, text => withLine(text, edit.line, `${board.skillCheck} ${typed}`))
    return undefined
  }
  if (edit.line === SKILL_CHECK) {
    await editBoard($, text => withLine(text, edit.line, `${value} ${board.skillCheckModel} ${board.skillCheckEffort}`))
    return undefined
  }
  // Auto mode first: a switch that says allow while auto mode still refuses is what the press is there to end.
  if (edit.line === NESTED_STARTS_LINE && value === 'allow') await setNestedStarts($, true)
  const isIdle = edit.line === 'mcp idle'
  await editBoard($, text => (isIdle && value === labels.untouched ? withoutLine(text, edit.line) : withLine(text, edit.line, value)))
  // Forbid holds whatever settings.json is like.
  if (edit.line === NESTED_STARTS_LINE && value !== 'allow') await setNestedStarts($, false)
  if (isIdle) {
    await syncDesktop($, board)
    takeDesktopNote()
  }
  return undefined
}
