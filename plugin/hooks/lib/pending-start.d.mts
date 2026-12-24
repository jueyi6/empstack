import type { Io } from './io.mjs'

export type PendingStart = { model?: string; effort?: string; unwatched?: true; done?: true; raisedModel?: string; unanswered?: true; at: number }

export declare const UNWATCHED: string
export declare function markStart(io: Io, brief: string, fact: Omit<PendingStart, 'at'>, now?: number): Promise<void>
export declare function markRaise(io: Io, brief: string, fact: Omit<PendingStart, 'at'>, now?: number): Promise<string>
export declare function answerStart(io: Io, file: string, now?: number): Promise<void>
export declare function dropStart(io: Io, file: string): Promise<void>
export declare function finishStart(io: Io, file: string, raisedModel?: string): Promise<boolean>
export declare function takeStart(io: Io, text: string, wait: (file: string) => Promise<boolean>, pick: (raises: PendingStart[]) => Promise<number>, now?: number): Promise<PendingStart | undefined>
