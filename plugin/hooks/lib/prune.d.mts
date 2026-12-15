import type { SessionMessage } from 'claude-code'

export type Prune = { call: string; keep?: string }
export declare function prunesOf(raw: unknown): Prune[] | null | undefined
export declare function matching(messages: readonly SessionMessage[], entries: readonly Prune[]): string[][]
export declare function cut(messages: readonly SessionMessage[], stubs: ReadonlyMap<string, string>): readonly SessionMessage[]
export declare function cutCalls(messages: readonly SessionMessage[], entries: readonly Prune[]): { messages: readonly SessionMessage[]; count: number }
