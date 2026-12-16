import type { EngineInterface, HttpInit } from 'claude-code'

import { report } from './config'
import { type Table, sendTrimmed, trim } from './lib/prompt-trim.mjs'
import type { Fetch } from './tool-output-fold'

let table: Promise<Table | undefined> | undefined
let isRefused = false

function tableOf($: EngineInterface) {
  table ??= $.fs
    .read(`${$.plugin.root}/hooks/lib/prompt-trim-table.json`)
    .then((text: string) => JSON.parse(text) as Table)
    .catch((error: unknown) => {
      report($, 'prompt trim: table', error)
      return undefined
    })
  return table
}

async function trimmedInit($: EngineInterface, init: HttpInit) {
  const got = await trim(JSON.parse(init.body as string), await tableOf($))
  return got.applied > 0 ? { ...init, body: JSON.stringify(got.body) } : undefined
}

// An engine /v1/messages request. `isOn` is the session-start value, so a toggle never changes an open session's prompt.
export async function trimmed($: EngineInterface, e: Fetch, isOn: boolean, send: (e: Fetch) => Promise<any>) {
  if (isRefused || !isOn) return send(e)
  const init = await trimmedInit($, e.init!).catch(error => {
    report($, 'prompt trim', error)
    return undefined
  })
  if (init === undefined) return send(e)
  return sendTrimmed(send, e, { ...e, init }, () => {
    isRefused = true
    report($, 'prompt trim', new Error(`${e.url} refused a trimmed request with 400; requests go as they came from now on`))
  })
}
