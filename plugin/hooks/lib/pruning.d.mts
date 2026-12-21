import type { Io } from './io.mjs'

type Input = { session_id: string; cwd?: string; agent_id?: string }
export type Left = { listed: string[]; hidden: Set<string>; folded: Set<string> }
export declare const NONE: Left
export declare const LOADED_IN_FULL: RegExp[]
export declare function selected(query: unknown): string[]
export declare function broughtBack(left: Left, search: { query?: unknown; max_results?: unknown }, matches: readonly string[], pool: ReadonlySet<string>): { loads: string[]; lists: string[] }
export declare function show(left: Left, tools: string[], input: Input, io: Io): Promise<void>
