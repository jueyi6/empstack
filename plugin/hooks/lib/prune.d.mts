import type { SessionMessage } from 'claude-code'

export type Prune = { call: string; keep?: string }
export declare function prunesOf(raw: unknown): Prune[] | null | undefined
export declare function matching(messages: readonly SessionMessage[], entries: readonly Prune[]): string[][]
export declare function cut(messages: readonly SessionMessage[], stubs: ReadonlyMap<string, string>): readonly SessionMessage[]
export declare const CUT_SIZE: number
export declare const KEPT_RESULTS: number
export declare function cutAged(messages: readonly SessionMessage[]): { messages: readonly SessionMessage[]; count: number; freed: number }
export declare function isEnough(now: { tokens?: number; point: number } | undefined, freed: number): boolean
export declare function cutCalls(messages: readonly SessionMessage[], entries: readonly Prune[]): { messages: readonly SessionMessage[]; count: number }
