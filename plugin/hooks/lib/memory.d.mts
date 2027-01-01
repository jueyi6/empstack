import type { Io } from './io.mjs'

export type Place = {
  /** The folder of the project's entries. */
  folder: string
  /** The folder of what holds in every project; left out, only the project's entries are read. */
  person?: string
  /** Where the values they held before are kept. */
  replaced: string
  /** The checkouts whose paths an entry may name. */
  roots: string[]
  isWindows: boolean
  /** The project's main folder. */
  path?: string
  /** Where the project was when it was last noted, for one that is elsewhere by now. */
  movedFrom?: string
  home?: string
  /** The folder for temporary files. */
  temp?: string
}
export type Files = Io & {
  /** Saves over a file only while it still holds `was`, undefined for none; rejects when it holds something else by now. */
  put(path: string, was: string | undefined, text: string): Promise<void>
  /** Reads a file as its folder's listing just showed it; left out, `read` does. */
  readListed?(path: string, listed: { mtime: number; size?: number }): Promise<string | undefined>
}
export declare const MEMORY_TOOL: 'mcp__empstack__memory'
export declare const MEMORY_TOOL_DESCRIPTION: string
export declare const MEMORY_INPUT: Record<string, unknown>
/** Undefined where no config folder is known. */
export declare function projectMemory(cwd: string, io: Io): Promise<Place | undefined>
export declare function noteProject(place: Place, io: Io): Promise<void>
/** Each entry by its subject. */
export declare function entriesOf(place: Place, io: Io): Promise<Map<string, { name: string; path: string; text?: string }[]>>
export declare function projectEntries(place: Place, io: Io): ReturnType<typeof entriesOf>
export type Fact = {
  subject: string
  name: string
  path: string
  topic: string
  fact: string
  basis: string
  detail: string
  isAlways: boolean
  /** Whether it is the person's word or decision, undefined where nobody looked. */
  isPerson?: boolean
  files: string[]
  commands: string[]
  /** What each file held when the fact was confirmed, in short. */
  prints: Record<string, string>
  confirmed: string
}
export declare function factsIn(place: Place, io: Io): Promise<Fact[]>
/** What the rules told whole at every start may take together, in characters. */
export declare const RULES: number
/** The characters the facts take where they are told whole. */
export declare function sizeOf(facts: Fact[]): number
/** About how many tokens the facts take where they are told whole. */
export declare function tokensOf(facts: Fact[]): number
/** Whether the fact is one of every project's. */
export declare function isOnPerson(fact: { path: string }, place: Place): boolean
/** Whether every session is told all of them at its start. */
export declare function fitsStart(facts: Fact[]): boolean
export declare function slug(raw: unknown): string
/** The text without its links. */
export declare function unlinked(text: string): string
/** Whether subagents of this type get nothing of the memory. */
export declare function isToldNothing(type: string): boolean
export type Changed = { result: string; subject: string; deny?: undefined } | { deny: string; result?: undefined; subject?: undefined }
/** Saves, replaces or deletes one entry. Rejects when a file cannot be read or written. */
export declare function change(input: Record<string, unknown>, place: Place, seen: Map<string, string>, io: Files, now?: Date, confirmed?: Date): Promise<Changed>
/** `change` for the `memory` tool: holds a refused call in `seen`, and `resend` sends it again with the fields given changed. */
export declare function save(input: Record<string, unknown>, place: Place, seen: Map<string, string>, io: Files, now?: Date): Promise<Changed>
/** The input of a call that reads the memory, as if its folder were in the project; undefined for any other call. */
export declare function asInProject(tool: string, input: Record<string, unknown>, place: Place, cwd: string): Record<string, unknown> | undefined
/** Whether the text holds a key or a password itself. */
export declare function holdsSecret(text: string): boolean
export type PastChange = { name: string; isGone?: boolean; isNew?: boolean; kept?: string }
/** Whether a shell call could change the entries without its words saying so. */
export declare function mayReach(input: { tool_name: string; tool_input: Record<string, unknown>; cwd: string }, root: string): boolean
/** What changed in the entries past the tool since `before` was read, with the old text kept. */
export declare function changedPast(before: Awaited<ReturnType<typeof entriesOf>>, place: Place, io: Files, since: number, now?: Date): Promise<PastChange[]>
export declare function pastNote(changed: PastChange[]): string
export declare function writesPast(input: { tool_name: string; tool_input: Record<string, unknown>; cwd: string }, root: string, where: { home?: string; isWindows: boolean }): boolean
