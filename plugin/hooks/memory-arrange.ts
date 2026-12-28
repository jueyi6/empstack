// Puts facts that have no topic in order beside the person's work: what an import made, and files written by hand.
import type { EngineInterface } from 'claude-code'

import { takes } from './io'
import { ARRANGER, arrangePrompt, dueArrange, keepArranged, merge, planned } from './lib/memory-arrange.mjs'
import { atMost } from './lib/memory-import.mjs'
import { under } from './lib/paths.mjs'
import { ask, files, lockOf, placeOf } from './memory'
import { rereadFacts } from './memory-give'
import { changing } from './shared-files'

const AT_ONCE = 4

// Resolves how many entries fewer there are.
export async function arrange($: EngineInterface): Promise<number> {
  const place = await placeOf($)
  if (!place) return 0
  // The marker's version is from before it is read, so of two sessions at once one takes the work.
  const marker = await $.fs.stat(under(place.folder, '.arrange.json')).catch(() => undefined)
  const due = await dueArrange(place, files($), new Date(await $.clock.now()))
  if (!due || !(await takes($, due.marker, marker, due.started))) return 0
  const prompt = arrangePrompt(due.facts)
  const first = await ask($, ARRANGER, prompt, 300_000)
  let plan = planned(first, due.facts)
  if (!plan || plan.missing.length)
    plan = planned(await ask($, ARRANGER, `${prompt}\n\nYou answered:\n${first}\n\n${plan ? `These have no topic yet: ${plan.missing.join(', ')}.` : 'That is not the JSON asked for.'} Send the whole JSON again with that mended.`, 300_000), due.facts) ?? plan
  if (!plan) throw new Error('the answer was no plan')
  const { same } = plan
  const filed = plan
  await changing($, lockOf(place), () => keepArranged(filed, place, files($)))
  const inTurn = atMost(AT_ONCE)
  const merged = await Promise.all(
    same.map(names => merge(names, place, files($), text => inTurn(() => ask($, ARRANGER, text, 180_000)), work => changing($, lockOf(place), work)).then(isOne => (isOne ? names.length - 1 : 0))),
  )
  rereadFacts()
  return merged.reduce((sum, count) => sum + count, 0)
}
