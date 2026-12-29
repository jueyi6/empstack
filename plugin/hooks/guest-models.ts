// The models of other companies the person has (guests.ts), as their bridges told them last. Kept between sessions, since Claude Code needs them at
// the start and a bridge takes a second or two to tell them.
import type { EngineInterface } from 'claude-code'

import { stateRoot } from './config'
import { COMPANIES, type Company } from './lib/switchboard.mjs'
import type { Linked } from './panel'

// `window` is in tokens.
type Model = { id: string; name: string; window?: number }
// The company's default model for the person, and every model Claude Code can run on, that one first.
export type Guest = Model & { models: Model[]; images?: Model[] }

export const guests = new Map<Company, Guest>()
// The companies whose models this computer can start now.
export const usable = new Set<Company>()
// The companies the person disconnected. empstack stays away from their Codex sign-in and their key until they press Connect.
export const off = new Set<Company>()
// When its bridge last told each company's models, so a new one is found without the person using that company.
export const toldAt = new Map<Company, number>()
// Why a company that worked takes the person's sign-in or key no longer.
export const lost = new Map<Linked, string>()
// Why the last try to connect one failed (connect.ts).
export const failed = new Map<Linked, string>()
// What the person should know of one that works.
export const notes = new Map<Linked, string>()
// The ones just connected and not used since: their row says how to use them.
export const fresh = new Set<Linked>()
// When each was last connected by a press, in any session, which tells a new sign-in or key behind the same models.
export const linked = new Map<Company, number>()

// Their rows in Claude Code's /model list (lib/hub.mjs). The mark at the end tells empstack's rows from the person's.
const VIA: Record<Company, string> = { gpt: 'Through your Codex CLI (empstack)', gemini: 'Through your Gemini API key (empstack)' }
export const rows = () => COMPANIES.flatMap(company => (guests.get(company)?.models ?? []).map(({ id, name }) => ({ model: id, label: name, description: VIA[company] })))

export async function guestFile($: EngineInterface, company: Company) {
  return `${await stateRoot($)}/${company}-model.json`
}

export async function keep($: EngineInterface, company: Company, guest: Guest) {
  guests.set(company, guest)
  toldAt.set(company, await $.clock.now())
  off.delete(company)
  await $.fs.write(await guestFile($, company), JSON.stringify({ ...guest, linked: linked.get(company), told: toldAt.get(company) }))
}

// A reason in place of a model is why the bridge refused the sign-in or key, and `at` when; `isOff` is the person's own press.
type Kept = (Guest & { linked?: number; told?: number }) | { reason: string; at?: number } | { isOff: true }
export async function readGuest($: EngineInterface, company: Company): Promise<Kept | undefined> {
  const kept = await $.fs.read(await guestFile($, company)).then(text => JSON.parse(text) as Kept).catch(() => undefined)
  if (kept && 'models' in kept) {
    const { linked: at, told, ...guest } = kept
    toldAt.set(company, told ?? 0)
    guests.set(company, guest)
    if (at !== undefined) linked.set(company, at)
  }
  if (kept && 'isOff' in kept) {
    off.add(company)
    guests.delete(company)
  } else off.delete(company)
  return kept && ('models' in kept || 'reason' in kept || 'isOff' in kept) ? kept : undefined
}

export async function turnOff($: EngineInterface, company: Company) {
  await $.fs.write(await guestFile($, company), JSON.stringify({ isOff: true }))
  off.add(company)
  guests.delete(company)
}

export async function readGuests($: EngineInterface) {
  for (const company of COMPANIES) await readGuest($, company)
}
