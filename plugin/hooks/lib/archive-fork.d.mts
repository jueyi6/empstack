export declare const ARCHIVE_PROMPT: string
export declare const ARCHIVE_REFUSAL: string
export declare const ARCHIVE_NO_COMPACT: string
export declare const ARCHIVE_LIFE_MS: number
export declare function archiveExpired(id: string): string
export declare function archiveNote(id: string): string
export declare function materialized(fork: string, parent: string, agentId: string): { text: string; reason?: undefined } | { reason: string; text?: undefined }
