import type { Io } from './io.mjs'

export type Place = {
  /** The folder of the project's files. */
  folder: string
  /** The folder of what holds in every project. */
  person: string
  /** Where what the files held before is kept. */
  replaced: string
  /** The checkout the session is in. */
  dir: string
  isWindows: boolean
  /** The project's main folder. */
  path: string
  /** Where the project was when it was last noted, for one that is elsewhere by now. */
  movedFrom?: string
  home?: string
}
export type Doc = { name: string; path: string; text: string; isPerson: boolean; isRules: boolean; when: string }
type Call = { tool_name: string; tool_input?: Record<string, unknown>; cwd: string }
/** What a file may hold, in characters. */
export declare const TOPIC_MOST: number
/** Undefined where no config folder is known. */
export declare function projectMemory(cwd: string, io: Io): Promise<Place | undefined>
export declare function noteProject(place: Place, io: Io): Promise<void>
/** The files of the memory, the project's first. Rejects when one cannot be read. */
export declare function docsIn(place: { folder: string; person?: string }, io: Io): Promise<Doc[]>
/** A file's text without its `when:` line. */
export declare function bodyOf(doc: { text: string; isRules?: boolean }): string
/** About how many tokens a text takes. */
export declare function tokensOf(text: string): number
/** What the main conversation is told at its start. */
export declare function indexNote(docs: Doc[], place: Place): string
/** The same for a subagent, undefined for an empty memory. */
export declare function agentNote(docs: Doc[], place: Place): string | undefined
/** Whether subagents of this type get nothing of the memory. */
export declare function isToldNothing(type: string): boolean
/** The files under `root` that a call changes by its own words. */
export declare function changedBy(call: Call, root: string, where: Place): string[]
/** The files under `root` that a call names, to read or to change. */
export declare function namedBy(call: Call, root: string, where: Place): string[]
/** Why a change may not be made. */
export declare function refusal(input: Record<string, unknown>): string | undefined
/** What is wrong with a file as it stands, '' for nothing. */
export declare function faultsOf(path: string, text: string): string
/** Whether a file is a fact as the memory kept them until 2027-01. */
export declare function isOldFact(text: string): boolean
/** The lines of the topic files that old facts come to, by name; `taken` are names no topic may have. */
export declare function topicsFrom(facts: { name?: string; text: string }[], taken?: string[]): Map<string, string[]>
/** A topic file with these lines added to what it held, each once. */
export declare function withBlocks(name: string, before: string | undefined, blocks: string[]): string
/** The input of a call that names the memory's folder, with a folder of the project in its place. Undefined for a call that names no memory or changes something. */
export declare function asInProject(tool: string, input: Record<string, unknown>, place: Place, cwd: string): Record<string, unknown> | undefined
