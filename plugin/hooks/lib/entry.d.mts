import type { Io } from './io.mjs'

/** Whether Claude Code keeps its own memory in this session. */
export declare function isAutoMemoryOn(settings: { autoMemoryEnabled: unknown; disableAutoMemory: string | undefined }): boolean
/** The folder of Claude Code's own memory for a session with this transcript in this folder. */
export declare function memoryFolder(transcript: string, cwd: string, io: Io): Promise<string>
/** Whether the session owes the memory note: empstack:slim's own prompt has none. */
export declare function slimMemory(settings: { agent: unknown; autoMemoryEnabled: unknown; disableAutoMemory: string | undefined }): boolean
