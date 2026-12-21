import type { Io } from './io.mjs'

export declare const SESSIONS: number
export declare function skillsDir(cwd: string, io: Io): Promise<string>
export declare function recordSession(dir: string, sid: string, io: Io, now?: number, sessions?: number): Promise<void>
export declare function recordCall(dir: string, sid: string, io: Io, skill: string, now?: number): Promise<void>
export declare function foldedListing(text: string, dir: string, sid: string, io: Io, options: { skills: Set<string>; own: string; sessions?: number }): Promise<string>
