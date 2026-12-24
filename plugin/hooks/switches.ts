// The switchboard (switches.md) and the reply language: what they hold now, and a change to the switchboard.
import type { EngineInterface } from 'claude-code'

import { configDir, languageFile, readOr, switchesFile, textOf } from './config'
import { off, readGuests, rows } from './guest-models'
import { syncHub } from './lib/hub.mjs'
import { parseSwitches } from './lib/switchboard.mjs'
import type { Switchboard } from './lib/switchboard.mjs'
import { LABELS, labelsFor, switchesOf } from './panel'
import { changing, put } from './shared-files'

export let labels = LABELS.English
let spoken: unknown
let replyLanguage: string | undefined
export let board = parseSwitches('')
let boardPath: string | undefined
let boardText: string | undefined
export let settingsPath: string | undefined
let hubPath: string | undefined
let lockPath: string | undefined
export let started = board
export let isSidebarOn = true
export let isAdaptive = false

export async function configs($: EngineInterface) {
  const [dir, board] = await Promise.all([configDir($), switchesFile($)])
  boardPath = board
  settingsPath = dir && `${dir}/settings.json`
  hubPath = dir && `${dir}/empstack/hub.json`
  lockPath = dir && `${dir}/empstack/edit.lock`
  return boardNow($)
}

// The switchboard's text now; undefined where there is none, null where it cannot be read. A program that writes in place empties the file first, so one that
// held text and reads as empty is read again, and counts as one that cannot be read while it stays so.
const BLANK_READS = 5
let isBoardRead = false
const isBlank = (text: string | undefined) => text === undefined || text.trim() === ''
async function boardNow($: EngineInterface) {
  if (boardPath === undefined) return undefined
  for (let reads = 1; ; reads++) {
    const read = await textOf($, boardPath)
    const isSudden = typeof read === 'string' && isBlank(read) && (!isBoardRead || !isBlank(boardText))
    if (!isSudden) return read
    if (reads === BLANK_READS) return isBoardRead ? null : read
    await new Promise<void>(done => setTimeout(done, 20))
  }
}

// Reading, changing and saving the switchboard, settings.json and the record takes one turn at a time, or the later save undoes the earlier one:
// `inTurn` within this session, `changing` among sessions.
let last: Promise<unknown> = Promise.resolve()
function inTurn<T>(work: () => Promise<T>): Promise<T> {
  const mine = last.then(work)
  last = mine.catch(() => undefined)
  return mine
}

async function changingFiles<T>($: EngineInterface, work: () => Promise<T>): Promise<T> {
  if (lockPath === undefined) throw new Error('no config folder')
  return changing($, lockPath, work)
}
export async function changeFiles<T>($: EngineInterface, work: () => Promise<T>): Promise<T> {
  return inTurn(() => changingFiles($, work))
}

// Settings go first and the record last, so a write that fails leaves the
// record behind and the next sync tries again. One that cannot be read skips the sync, and an empty switchboard counts as none.
async function planSync($: EngineInterface, text: string | undefined, [settingsPath, hubPath]: [string, string], isNewBoard: boolean) {
  const [settings, hub, running] = await Promise.all([textOf($, settingsPath), textOf($, hubPath), $.session.model().catch(() => undefined), readGuests($)])
  if (settings === null || hub === null) return undefined
  const out = syncHub({ board: isBlank(text) ? undefined : text, settings, hub, rows: rows(), gone: [...off], running, isNewBoard })
  return out && [out.board, out.settings, out.hub].some(next => next !== undefined) ? { settings, hub, out } : undefined
}

async function syncAutocompact($: EngineInterface, text: string | undefined, isNewBoard = false): Promise<string | undefined> {
  if (boardPath === undefined || settingsPath === undefined || hubPath === undefined) return text
  const [board, ...others] = [boardPath, settingsPath, hubPath] as const
  if (!(await planSync($, text, others, isNewBoard))) return text
  return changingFiles($, async () => {
    const now = await boardNow($)
    const plan = now === null ? undefined : await planSync($, now, others, isNewBoard)
    if (now === null || !plan) return now ?? text
    const { settings, hub, out } = plan
    if (out.settings !== undefined) await put($, others[0], settings, out.settings)
    if (out.board !== undefined) await put($, board, now, out.board)
    if (out.hub !== undefined) await put($, others[1], hub, out.hub)
    return out.board ?? now
  })
}

// settings.json is read only when the switchboard text changed, so an unchanged one costs one read.
// A switchboard that cannot be read keeps the one read last.
export async function reread($: EngineInterface) {
  return inTurn(() => readAgain($))
}

async function readAgain($: EngineInterface) {
  if (boardPath === undefined) await configs($)
  const read = await boardNow($)
  if (read === null) return false
  boardText = read === boardText ? read : await syncAutocompact($, read).catch(() => read)
  return seeBoard(parseSwitches(boardText ?? ''))
}

function seeBoard(read: Switchboard) {
  const isChanged = JSON.stringify(switchesOf(read)) !== JSON.stringify(switchesOf(board))
  board = read
  labels = labelsFor(board.sidebarLanguage, spoken, replyLanguage)
  return isChanged
}

// The sidebar's language where its switch says auto. Resolves whether the sidebar's words changed.
export async function readLanguages($: EngineInterface) {
  const before = labels
  ;[spoken, replyLanguage] = await Promise.all([$.settings.read({ key: 'language' }).catch(() => undefined), languageFile($).then(path => readOr($, path))])
  labels = labelsFor(board.sidebarLanguage, spoken, replyLanguage)
  return labels !== before
}

// Apart from the catalog, so a skill or playbook that fails to read costs only the list.
export async function loadConfigs($: EngineInterface) {
  const [text] = await Promise.all([configs($), readLanguages($)])
  boardText = text ?? undefined
  isBoardRead = text !== null
  seeBoard(parseSwitches(text ?? ''))
  started = board
  isSidebarOn = board.sidebar !== 'off'
  isAdaptive = board.adaptiveAutocompact === 'on'
}

export async function syncBoard($: EngineInterface) {
  await inTurn(async () => {
    boardText = await syncAutocompact($, boardText)
    seeBoard(parseSwitches(boardText ?? ''))
  })
}

export async function writeBoard($: EngineInterface, change: (text: string) => string) {
  return inTurn(() => rewrite($, change))
}

async function rewrite($: EngineInterface, change: (text: string) => string) {
  if (boardPath === undefined) await configs($)
  if (boardPath === undefined) throw new Error('no config folder')
  const path = boardPath
  let isNewBoard = false
  const next = await changingFiles($, async () => {
    const read = await boardNow($)
    if (read === null) throw new Error('switches.md cannot be read, or suddenly reads as empty')
    const text = read ?? ''
    isNewBoard = isBlank(read)
    const next = change(text)
    if (next !== text) await put($, path, read, next)
    return next
  })
  boardText = await syncAutocompact($, next, isNewBoard).catch(() => next)
  seeBoard(parseSwitches(boardText))
}
