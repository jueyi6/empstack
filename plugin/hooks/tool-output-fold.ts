import type { EngineInterface, HttpInit, ToolCallInput, ToolCallResult } from 'claude-code'

import { report } from './config'
import { BETA, savedPath, supports, tracker, withBeta } from './lib/tool-output-fold.mjs'

const reading = tracker()
// Every request waits for its folder's listing; a failed one is tried again.
const seeded = new Map<string, Promise<void>>()

// Beside Claude Code's own saved outputs, in the session's folder, so they go when Claude Code clears the transcript.
async function folderOf($: EngineInterface) {
  const { transcriptPath } = await $.session.info()
  return transcriptPath ? `${transcriptPath.replace(/\\/g, '/').replace(/\.jsonl$/, '')}/tool-results` : undefined
}

async function shaped($: EngineInterface, init: HttpInit, isOn: boolean) {
  if (!(init.body as string).includes('"tool_result"')) return undefined
  const body = JSON.parse(init.body as string)
  const dir = supports(body.model) ? await folderOf($) : undefined
  if (dir === undefined) return undefined
  if (!seeded.has(dir))
    seeded.set(
      dir,
      $.fs.list(dir).then(
        (entries: { name: string; kind: string }[]) => reading.seed(entries.filter(f => f.kind === 'file').map(f => f.name)),
        () => void seeded.delete(dir),
      ),
    )
  await seeded.get(dir)
  await Promise.all(
    reading.toSave(body, isOn).map(({ id, text }) =>
      $.fs.write(savedPath(dir, id), text).then(
        () => reading.saved(id),
        (error: unknown) => report($, 'tool output fold: save', error),
      ),
    ),
  )
  if (!reading.shape(body, dir)) return undefined
  return { ...init, body: JSON.stringify(body), headers: withBeta(init.headers, BETA) }
}

export const saw = (e: ToolCallInput) => reading.saw(e)

export function withNote(e: ToolCallInput, out: ToolCallResult, isOn: boolean): ToolCallResult {
  if (out.deny !== undefined) return out
  const result = out.result as { stdout?: unknown } | undefined
  const stdout = reading.noted(e, result?.stdout, isOn)
  return stdout === undefined ? out : ({ ...out, result: { ...result, stdout } } as ToolCallResult)
}

export type Fetch = { url: string; init?: HttpInit }

// An engine /v1/messages request.
export async function folded($: EngineInterface, e: Fetch, isOn: boolean, send: (e: Fetch) => Promise<any>) {
  if (reading.isBroken()) return send(e)
  const init = await shaped($, e.init!, isOn).catch(error => {
    report($, 'tool output fold', error)
    return undefined
  })
  if (init === undefined) return send(e)
  const got = await send({ ...e, init })
  if ('deny' in got || got.value.status !== 400) return got
  // A 400 the request as it came also gets is not this one's.
  const again = await send(e)
  if (!('deny' in again) && again.value.status !== 400) {
    reading.refused()
    report($, 'tool output fold', new Error(`${e.url} refused a changed request with 400; requests go as they came from now on`))
  }
  return again
}
