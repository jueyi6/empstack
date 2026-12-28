import type { EngineInterface } from 'claude-code'

import { rearm } from './compaction'
import { report } from './config'
import { cacheTtl, compaction, readCacheTtl, readCompaction } from './settings'
import { board, isAdaptive, reread } from './switches'

// The main prompt cache lives an hour. Claude Code's own idle compaction only writes a summary ahead in the desktop app
// and was seen not to take (2.1.358), so the Lead is woken instead: the request keeps the cache, and the Lead compacts.
export const WAKE_AFTER_MS = 55 * 60_000
// An away person gets no more: three kept hours cost about a fifth of writing the cache once more.
const MOST = 3
export const WAKE_PROMPT = 'empstack idle wake: no input for 55 minutes, and the prompt cache expires in 5. If the work can go on from a summary, call mcp__empstack__adaptive-autocompact now with `compact` naming what to keep and no `next`. Else answer in one line. Start no other work.'

// A timer set before anything else happened is void.
let moment = 0
let wakes = 0

export const stirred = () => void moment++
export const spoke = () => void (wakes = 0)

export function forgetWakes() {
  stirred()
  spoke()
}

export function armWake($: EngineInterface) {
  const at = ++moment
  if (board.idleWake === 'on') $.clock.after(WAKE_AFTER_MS, () => wake($, at))
}

async function wake($: EngineInterface, at: number) {
  try {
    if (at !== moment) return
    // Another session or an editor may have changed the settings since the last prompt.
    await Promise.all([reread($), readCacheTtl($), readCompaction($)])
    if (board.idleWake !== 'on' || !isAdaptive || compaction.disabledBy || cacheTtl.main !== '1h' || wakes >= MOST) return
    // The engine's own cache life, where it says: a plan past its limit or an API key gets 5 minutes with no setting saying so.
    const { context: { tokens }, promptCache } = await $.session.usage()
    if (promptCache?.ttl === '5m') return
    if (tokens === undefined || tokens < compaction.minTokens || at !== moment) return
    wakes++
    rearm()
    await $.prompt.submit({ text: WAKE_PROMPT })
  } catch (error) {
    report($, 'idle wake', error)
  }
}
