import type { EngineInterface, HttpInit } from 'claude-code'

import { report } from './config'
import { type Table, overlay, sendOverlaid } from './lib/prompt-overlay.mjs'
import type { Fetch } from './tool-output-fold'

let table: Promise<Table | undefined> | undefined
let isRefused = false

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
  const got = await overlay(JSON.parse(init.body as string), await tableOf($))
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
    report($, 'system prompt overlay', new Error(`${e.url} refused a overlaid request with 400; requests go as they came from now on`))
  })
}
