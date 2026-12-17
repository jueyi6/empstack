import type { EngineInterface, HttpInit } from 'claude-code'

import { overlayRulesFile, report } from './config'
import { type Rule, type Table, applyRules, overlay, parseRules, sendOverlaid } from './lib/prompt-overlay.mjs'
import type { OverlayCount } from './panel'
import type { Fetch } from './tool-output-fold'

let table: Promise<Table | undefined> | undefined
let rules: Promise<Rule[]> | undefined
let isRefused = false
let fullest: OverlayCount | undefined
let mine: OverlayCount | undefined

// For the sidebar: patches the session's fullest request matched, of the table's, and the same for the person's own
// rules; none once a 400 turned the overlay off.
export const overlayCount = () => (isRefused || !fullest ? undefined : { ...fullest, ...(mine && { mine }) })

// A new session (clear, resume) reads the person's rules again.
export function forgetRules() {
  rules = undefined
  mine = undefined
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
  const got = await overlay(JSON.parse(init.body as string), loaded)
  const ruled = own.length > 0 ? applyRules(got.body, own) : { body: got.body, applied: 0 }
  if (loaded && got.applied > (fullest?.applied ?? -1)) fullest = { applied: got.applied, total: loaded.patches.length }
  if (own.length > 0 && ruled.applied > (mine?.applied ?? -1)) mine = { applied: ruled.applied, total: own.length }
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
