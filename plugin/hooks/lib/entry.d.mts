/** Whether Claude Code keeps its own memory in this session. */
export declare function isAutoMemoryOn(settings: { autoMemoryEnabled: unknown; disableAutoMemory: string | undefined }): boolean
/** Whether the session owes the memory note: empstack:slim's own prompt has none. */
export declare function slimMemory(settings: { agent: unknown; autoMemoryEnabled: unknown; disableAutoMemory: string | undefined }): boolean
