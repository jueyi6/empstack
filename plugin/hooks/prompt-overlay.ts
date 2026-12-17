import type { EngineInterface, HttpInit } from 'claude-code'

import { report } from './config'
import { type Table, overlay, sendOverlaid } from './lib/prompt-overlay.mjs'
import type { OverlayCount } from './panel'
import type { Fetch } from './tool-output-fold'

let table: Promise<Table | undefined> | undefined
let isRefused = false
let fullest: OverlayCount | undefined

// For the sidebar: patches the session's fullest request matched, of the table's; none once a 400 turned the overlay off.
export const overlayCount = () => (isRefused ? undefined : fullest)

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

async function overlaidInit($: EngineInterface, init: HttpInit) {
  const loaded = await tableOf($)
  const got = await overlay(JSON.parse(init.body as string), loaded)
  if (loaded && got.applied > (fullest?.applied ?? -1)) fullest = { applied: got.applied, total: loaded.patches.length }
  return got.applied > 0 ? { ...init, body: JSON.stringify(got.body) } : undefined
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
