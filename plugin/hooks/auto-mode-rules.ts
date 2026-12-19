import type { EngineInterface } from 'claude-code'

import { report } from './config'
import { io } from './io'
import { TITLE, withoutOwn } from './lib/auto-mode-rules.mjs'
import { sendOverlaid } from './lib/prompt-overlay.mjs'
import { prunedRules } from './lib/te/events.mjs'
import type { Fetch } from './tool-output-fold'

let isRefused = false
// /reload-plugins loads this module again in the same process, and the requests after it repeat the same texts.
const memo = ((globalThis as unknown as Record<symbol, Map<string, string>>)[Symbol.for('empstack.autoModeRules')] ??= new Map())

async function shortened($: EngineInterface, e: Fetch) {
  const body = JSON.parse(e.init!.body as string)
  const shorter = withoutOwn(body, await prunedRules({ session_id: await $.session.id() }, io($)), memo)
  return shorter && { ...e, init: { ...e.init!, body: JSON.stringify(shorter) } }
}

// An engine /v1/messages request. Tool pruning's deny rules leave the list auto mode shows Claude; Claude Code still applies them.
export async function withoutPruned($: EngineInterface, e: Fetch, send: (e: Fetch) => Promise<any>) {
  if (isRefused || !(e.init!.body as string).includes(JSON.stringify(TITLE).slice(1, -1))) return send(e)
  const shorter = await shortened($, e).catch(error => {
    report($, 'auto mode rules', error)
    return undefined
  })
  if (!shorter) return send(e)
  return sendOverlaid(send, e, shorter, () => {
    isRefused = true
    report($, 'auto mode rules', new Error(`${e.url} refused a request with a shorter rules list with 400; requests go as they came from now on`))
  })
}
