// The switchboard (switches.md) and the reply language: what they hold now, and a change to the switchboard.
import type { EngineInterface } from 'claude-code'

import { configDir, heldAt, languageFile, readOr, save, switchesFile, untilSaved } from './config'
import type { Held } from './config'
import { off, readGuests, rows } from './guest-models'
import { syncHub } from './lib/hub.mjs'
import { parseSwitches } from './lib/switchboard.mjs'
import type { Switchboard } from './lib/switchboard.mjs'
import { LABELS, labelsFor, switchesOf } from './panel'

export let labels = LABELS.English
export let board = parseSwitches('')
let boardPath: string | undefined
let boardText: string | undefined
export let settingsPath: string | undefined
let hubPath: string | undefined
export let started = board
export let isSidebarOn = true
export let isAdaptive = false

export async function configs($: EngineInterface) {
  const [dir, board, language] = await Promise.all([configDir($), switchesFile($), languageFile($)])
  boardPath = board
  settingsPath = dir && `${dir}/settings.json`
  hubPath = dir && `${dir}/empstack/hub.json`
  return Promise.all([readOr($, language), readOr($, boardPath)])
}

// Reading, changing and saving the switchboard, settings.json and the record takes one turn at a time in this session; `save` holds off the other sessions.
let last: Promise<unknown> = Promise.resolve()
export function inTurn<T>(work: () => Promise<T>): Promise<T> {
  const mine = last.then(work)
  last = mine.catch(() => undefined)
  return mine
}

// The switchboard goes first: one read empty, as another session was writing it, misses there and never reaches settings.json.
// The record goes last, so a write that fails leaves it behind and the next sync tries again. A file that cannot be read skips the sync.
// `read` is the switchboard as just read, for the first try.
async function syncAutocompact($: EngineInterface, read?: Held): Promise<string | undefined> {
  if (boardPath === undefined || settingsPath === undefined || hubPath === undefined) return read?.text ?? boardText
  const [boardAt, settingsAt, hubAt] = [boardPath, settingsPath, hubPath]
  await readGuests($)
  let first = read
  let text = boardText
  await untilSaved('the switchboard or settings.json', async () => {
    const board = first ?? (await heldAt($, boardAt))
    // In the reverse of the order they are saved in, so a record is never newer than the settings beside it.
    const hub = await heldAt($, hubAt)
    const settings = await heldAt($, settingsAt)
    first = undefined
    if (board.text === null) return true
    text = board.text
    if (settings.text === null || hub.text === null) return true
    const out = syncHub({ board: board.text, settings: settings.text, hub: hub.text, rows: rows(), gone: [...off] })
    if (!out) return true
    if (out.board !== undefined && !(await save($, board, out.board))) return false
    text = out.board ?? board.text
    if (out.settings !== undefined && !(await save($, settings, out.settings))) return false
    return out.hub === undefined || (await save($, hub, out.hub)) !== undefined
  })
  return text
}

// settings.json is read only when the switchboard text changed, so an unchanged one costs one read.
// A switchboard that cannot be read keeps the one read last.
export async function reread($: EngineInterface) {
  return inTurn(() => readAgain($))
}

async function readAgain($: EngineInterface) {
  if (boardPath === undefined) await configs($)
  const read = boardPath === undefined ? undefined : await heldAt($, boardPath)
  const text = read?.text
  if (text === null) return false
  boardText = text === boardText ? text : await syncAutocompact($, read).catch(() => text)
  return seeBoard(parseSwitches(boardText ?? ''))
}

function seeBoard(read: Switchboard) {
  const isChanged = JSON.stringify(switchesOf(read)) !== JSON.stringify(switchesOf(board))
  board = read
  return isChanged
}

// Apart from the catalog, so a skill or playbook that fails to read costs only the list.
export async function loadConfigs($: EngineInterface) {
  const [settings, text] = await configs($)
  labels = labelsFor(settings)
  boardText = text
  board = parseSwitches(text ?? '')
  started = board
  isSidebarOn = board.sidebar !== 'off'
  isAdaptive = board.adaptiveAutocompact === 'on'
}

export async function syncBoard($: EngineInterface) {
  await inTurn(async () => {
    boardText = await syncAutocompact($)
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
  let next = ''
  let saved: Held | undefined
  await untilSaved('the switchboard', async () => {
    const read = await heldAt($, path)
    if (read.text === null) throw new Error('switches.md cannot be read')
    const text = read.text ?? ''
    next = change(text)
    saved = next === text ? { ...read, text } : await save($, read, next)
    return saved !== undefined
  })
  boardText = await syncAutocompact($, saved).catch(() => next)
  seeBoard(parseSwitches(boardText ?? ''))
}
