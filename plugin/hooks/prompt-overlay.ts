import type { EngineInterface, HttpInit } from 'claude-code'

import { overlayRulesFile, report } from './config'
import type { OverlayHealth } from './panel'
import { type Rule, type Shrink, type Table, WEAK_BELOW, applyRules, overlay, parseRules, promptTokens, sendOverlaid, shrinkOf } from './lib/prompt-overlay.mjs'
import type { Fetch } from './tool-output-fold'

let table: Promise<Table | undefined> | undefined
let rules: Promise<Rule[]> | undefined
let isRefused = false
let fullest: { size: number; saved: number } | undefined
let main: { system: number; shrink: Shrink } | undefined

// For the sidebar, while the switch is on: a 400 stopped the overlay, or the table barely matches; undefined while it works.
export const overlayHealth = (): OverlayHealth | undefined =>
  isRefused ? 'refused' : fullest && fullest.saved < WEAK_BELOW ? 'weak' : undefined

// For the sidebar's breakdown: the main thread's latest request before and after, the main thread being the one with the
// largest system prompt; undefined after a 400, when requests go as they came.
export const overlayShrink = (): Shrink | undefined => (isRefused ? undefined : main?.shrink)

// A new session (clear, resume) reads the person's rules again.
export function forgetRules() {
  rules = undefined
}

function tableOf($: EngineInterface) {
  table ??= $.fs
    .read(`${$.plugin.root}/hooks/lib/prompt-overlay.json`)
    .then((text: string) => JSON.parse(text) as Table)
    .catch((error: unknown) => {
      report($, 'system prompt overlay: table', error)
      return undefined
    })
  return table
}

// No file is no rules; a rule the file gets wrong is reported and left out.
function rulesOf($: EngineInterface) {
  rules ??= overlayRulesFile($).then(async path => {
    if (path === undefined || !(await $.fs.exists(path).catch(() => false))) return []
    const got = parseRules(await $.fs.read(path))
    for (const error of got.errors) report($, `system prompt overlay: ${path}`, new Error(error))
    return got.rules
  }).catch((error: unknown) => {
    report($, 'system prompt overlay: rules', error)
    return []
  })
  return rules
}

async function overlaidInit($: EngineInterface, init: HttpInit) {
  const [loaded, own] = await Promise.all([tableOf($), rulesOf($)])
  const original = JSON.parse(init.body as string)
  const got = await overlay(original, loaded)
  const size = promptTokens(original)
  if (size > (fullest?.size ?? -1)) fullest = { size, saved: size - promptTokens(got.body) }
  const ruled = own.length > 0 ? applyRules(got.body, own) : { body: got.body, applied: 0 }
  const shrink = shrinkOf(original, ruled.body)
  if (shrink.system[0] >= (main?.system ?? 0)) main = { system: shrink.system[0], shrink }
  return got.applied + ruled.applied > 0 ? { ...init, body: JSON.stringify(ruled.body) } : undefined
}

// An engine /v1/messages request. `isOn` is the session-start value, so a toggle never changes an open session's prompt.
export async function overlaid($: EngineInterface, e: Fetch, isOn: boolean, send: (e: Fetch) => Promise<any>) {
  if (isRefused || !isOn) return send(e)
  const init = await overlaidInit($, e.init!).catch(error => {
    report($, 'system prompt overlay', error)
    return undefined
  })
  if (init === undefined) return send(e)
  return sendOverlaid(send, e, { ...e, init }, () => {
    isRefused = true
    report($, 'system prompt overlay', new Error(`${e.url} refused an overlaid request with 400; requests go as they came from now on`))
  })
}
