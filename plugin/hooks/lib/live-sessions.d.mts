import type { Io } from './io.mjs'

export declare const HAND_OFF: 'mcp__ccd_session__hand_off_to_session'
export type LiveSession = { session: string; cwd?: string; start?: number; host?: string; isBusy: boolean }
export declare function startedSession(answer: { result?: unknown; text?: unknown }): { id: string; title: string } | undefined
export declare function runningSessions(io: Pick<Io, "list" | "read">, configDir: string | undefined, files: Map<string, { at: number; text: string }>): Promise<LiveSession[] | undefined>
