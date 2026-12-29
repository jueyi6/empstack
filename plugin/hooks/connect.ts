// Connecting GPT, Gemini and a Google plan from the sidebar: one press starts connect.mjs, which does it and says where it stands.
import type { EngineInterface } from 'claude-code'

import { PLAN, agyHere, planJoined, planParted } from './agy'
import { stateRoot } from './config'
import { failed, fresh, lost, notes } from './guest-models'
import { type Child, NO_NODE, codexHere, joined, messageOf, nodeHere, parted, stopBridge } from './guests'
import { isOurs } from './lib/codex.mjs'
import type { Company } from './lib/switchboard.mjs'
import type { LinkStep, Linked } from './panel'

// The companies being connected now.
export const steps = new Map<Linked, LinkStep>()
// The try under way of each company. A cancelled one is no longer here, and whatever still comes of it is dropped.
type Try = { token?: Child }
const tries = new Map<Linked, Try>()

// Gives why it failed.
async function follow($: EngineInterface, company: Linked, mine: Try): Promise<string | undefined> {
  const node = await nodeHere($)
  if (node === undefined) return NO_NODE
  const program = company === 'gpt' ? ((await codexHere($)).program ?? '') : company === PLAN ? await agyHere($) : undefined
  const folder = await stateRoot($)
  // connect.mjs renews this one, and Windows replaces no program that runs.
  if (isOurs(program, folder)) await stopBridge($, 'gpt')
  const { token } = await $.process.open({ argv: [node, `${$.plugin.root}/hooks/connect.mjs`, company, folder, ...(program ? [program] : [])] })
  mine.token = token
  // Cancelled while it started.
  if (tries.get(company) !== mine) return void (await $.process.close({ token }))
  let rest = ''
  for (;;) {
    const piece = await $.process.read({ token })
    if (tries.get(company) !== mine) return undefined
    if ('exit' in piece) return 'the connection ended by itself'
    if (piece.stream !== 'stdout' || !('text' in piece)) continue
    const lines = (rest + piece.text).split('\n')
    rest = lines.pop() ?? ''
    for (const line of lines) {
      const told = JSON.parse(line) as LinkStep | { done: true; note?: string } | { reason: string }
      if ('reason' in told) return told.reason
      if ('done' in told) {
        if (told.note !== undefined) notes.set(company, told.note)
        steps.set(company, { at: 'asking' })
        $.ui.invalidate('ui.render')
        return company === PLAN ? planJoined($) : joined($, company)
      }
      steps.set(company, told)
    }
    $.ui.invalidate('ui.render')
  }
}

export async function connect($: EngineInterface, company: Linked) {
  if (tries.has(company)) return
  const mine: Try = {}
  tries.set(company, mine)
  steps.set(company, { at: 'starting' })
  failed.delete(company)
  notes.delete(company)
  $.ui.invalidate('ui.render')
  const reason = await follow($, company, mine).catch(messageOf)
  if (tries.get(company) !== mine) return
  if (reason !== undefined) failed.set(company, reason)
  else fresh.add(company)
  if (company === 'gpt') await codexHere($)
  if (company === PLAN) await agyHere($)
  tries.delete(company)
  steps.delete(company)
  $.ui.invalidate('ui.render')
}

export async function cancel($: EngineInterface, company: Linked) {
  const token = tries.get(company)?.token
  tries.delete(company)
  steps.delete(company)
  $.ui.invalidate('ui.render')
  if (token !== undefined) await $.process.close({ token }).catch(() => undefined)
  // The install may have ended before the press.
  if (company === 'gpt') await codexHere($)
  if (company === PLAN) await agyHere($)
  $.ui.invalidate('ui.render')
}

// The key goes to the process alone: nothing here keeps or logs it.
export async function pasted($: EngineInterface, company: Linked, key: string) {
  const token = tries.get(company)?.token
  if (token !== undefined && key.trim()) await $.process.send({ token, text: `${key.trim()}\n` })
}

export async function disconnect($: EngineInterface, company: Linked) {
  fresh.delete(company)
  lost.delete(company)
  failed.delete(company)
  notes.delete(company)
  await (company === PLAN ? planParted($) : parted($, company as Company))
  $.ui.invalidate('ui.render')
  const node = company === 'gemini' ? await nodeHere($) : undefined
  if (node !== undefined) await $.process.run([node, `${$.plugin.root}/hooks/connect.mjs`, 'forget', await stateRoot($)])
}
