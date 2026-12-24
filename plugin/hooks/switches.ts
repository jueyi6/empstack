// The switchboard (switches.md) and the reply language: what they hold now, and a change to the switchboard.
import type { EngineInterface } from 'claude-code'

import { configDir, languageFile, readOr, switchesFile, textOf } from './config'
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

// Reading, changing and saving the switchboard, settings.json and the record takes one turn at a time, or the later save undoes the earlier one.
let last: Promise<unknown> = Promise.resolve()
export function inTurn<T>(work: () => Promise<T>): Promise<T> {
  const mine = last.then(work)
  last = mine.catch(() => undefined)
  return mine
}

// Settings go first and the record last, so a write that fails leaves the
// record behind and the next sync tries again. One that cannot be read skips the sync.
async function syncAutocompact($: EngineInterface, text: string | undefined): Promise<string | undefined> {
  if (boardPath === undefined || settingsPath === undefined || hubPath === undefined) return text
  const [settings, hub, running] = await Promise.all([textOf($, settingsPath), textOf($, hubPath), $.session.model().catch(() => undefined), readGuests($)])
  const out = settings === null || hub === null ? undefined : syncHub({ board: text, settings, hub, rows: rows(), gone: [...off], running })
  if (!out) return text
  if (out.settings !== undefined) await $.fs.write(settingsPath, out.settings)
  if (out.board !== undefined) await $.fs.write(boardPath, out.board)
  if (out.hub !== undefined) await $.fs.write(hubPath, out.hub)
  return out.board ?? text
}

// settings.json is read only when the switchboard text changed, so an unchanged one costs one read.
// A switchboard that cannot be read keeps the one read last.
export async function reread($: EngineInterface) {
  return inTurn(() => readAgain($))
}

async function readAgain($: EngineInterface) {
  if (boardPath === undefined) await configs($)
  const read = boardPath === undefined ? undefined : await textOf($, boardPath)
  if (read === null) return false
  boardText = read === boardText ? read : await syncAutocompact($, read).catch(() => read)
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
  const read = await textOf($, boardPath)
  if (read === null) throw new Error('switches.md cannot be read')
  const text = read ?? ''
  const next = change(text)
  if (next !== text) await $.fs.write(boardPath, next)
  boardText = await syncAutocompact($, next).catch(() => next)
  seeBoard(parseSwitches(boardText))
}
