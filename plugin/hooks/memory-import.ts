// Takes over what Claude Code's own memory of the project holds, beside the person's work. The entries are kept a unit at a time, so a session that ends leaves the rest to the next one.
import type { EngineInterface } from 'claude-code'

import { report } from './config'
import { autoMemoryOn, io, takes } from './io'
import { readLanguage } from './lib/language-names.mjs'
import { MOVER, atMost, dueImport, endRun, keepUnit, knownIn, moved, newsOf, toldEnd, toldStart, unitsOf } from './lib/memory-import.mjs'
import { under } from './lib/paths.mjs'
import { arrange } from './memory-arrange'
import { ask, files, lockOf, news, placeOf } from './memory'
import { builtinFolder } from './memory-start'
import { changing } from './shared-files'

// The calls a run makes at once: the 48 for 24 notes of 170 KB took 5.5 minutes.
const AT_ONCE = 4

let isReady = false
export async function readyImport($: EngineInterface) {
  isReady = (await placeOf($)) !== undefined
}
// On its own timer, since a turn waits for its hooks.
export function startImport($: EngineInterface) {
  if (!isReady) return
  isReady = false
  $.clock.after(0, () => takeOver($).then(isDone => (isDone ? undefined : arranged($)), error => report($, 'memory import', error)))
}

async function dateOf($: EngineInterface) {
  return new Date(await $.clock.now())
}
function arranged($: EngineInterface) {
  return arrange($).catch(error => (report($, 'memory: arranging', error), 0))
}
// Resolves whether there was something to take over.
async function takeOver($: EngineInterface): Promise<boolean> {
  const [place, source] = [await placeOf($), builtinFolder()]
  if (!place || !source) return false
  // As for the weekly check, the marker's version is from before it is read, so of two sessions at once one takes the run.
  const marker = await $.fs.stat(under(place.folder, '.import.json')).catch(() => undefined)
  const due = await dueImport(place, source, files($), await dateOf($))
  if (!due || !(await takes($, due.marker, marker, due.started))) return false
  const language = (await readLanguage(io($)).catch(() => undefined))?.name
  $.ui.log(toldStart(due.notes.length, language))
  const known = await knownIn(place, files($))
  const inTurn = atMost(AT_ONCE)
  const lock = lockOf(place)
  const counts = await Promise.all(
    unitsOf(due.notes).map(unit =>
      moved(unit, known, prompt => inTurn(() => ask($, MOVER, prompt, 300_000)))
        .then(read => changing($, lock, async () => keepUnit(read, unit, place, files($), await dateOf($))))
        .catch(error => (report($, 'memory import', error), 0)),
    ),
  )
  const taken = counts.reduce((sum, count) => sum + count, 0)
  const left = await changing($, lock, () => endRun(place, source, files($)))
  const made = taken - (taken ? await arranged($) : 0)
  $.ui.log(toldEnd({ made, left, isOn: await autoMemoryOn($) }, place, language))
  if (made) news.push(newsOf(made, place))
  return true
}
