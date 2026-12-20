// The models of other companies the person has (guests.ts), as their bridges told them last. Kept between sessions, since Claude Code needs them at
// the start and a bridge takes a second or two to tell them.
import type { EngineInterface } from 'claude-code'

import { stateRoot } from './config'
import { COMPANIES, type Company } from './lib/switchboard.mjs'

// `window` is in tokens.
type Model = { id: string; name: string; window?: number }
// The company's default model for the person, and every model Claude Code can run on, that one first.
export type Guest = Model & { models: Model[] }

export const guests = new Map<Company, Guest>()
// The companies whose models this computer can start now.
export const usable = new Set<Company>()

export const defaults = (): Partial<Record<Company, string>> => Object.fromEntries([...guests].map(([company, { id }]) => [company, id]))

// Their rows in Claude Code's /model list (lib/hub.mjs). The mark at the end tells empstack's rows from the person's.
const VIA: Record<Company, string> = { gpt: 'Through your Codex CLI (empstack)', gemini: 'Through your Gemini API key (empstack)' }
export const rows = () => COMPANIES.flatMap(company => (guests.get(company)?.models ?? []).map(({ id, name }) => ({ model: id, label: name, description: VIA[company] })))

export async function guestFile($: EngineInterface, company: Company) {
  return `${await stateRoot($)}/${company}-model.json`
}

export async function keep($: EngineInterface, company: Company, guest: Guest) {
  guests.set(company, guest)
  await $.fs.write(await guestFile($, company), JSON.stringify(guest))
}

// A reason in place of a model is why the bridge refused.
export async function readGuest($: EngineInterface, company: Company): Promise<Guest | { reason: string } | undefined> {
  const kept = await $.fs.read(await guestFile($, company)).then(text => JSON.parse(text) as Guest | { reason: string }, () => undefined)
  if (kept && 'models' in kept) guests.set(company, kept)
  return kept && ('models' in kept || 'reason' in kept) ? kept : undefined
}

export async function readGuests($: EngineInterface) {
  for (const company of COMPANIES) await readGuest($, company)
}
