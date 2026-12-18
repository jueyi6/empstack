export type ChildRecord = { session: string; start: number; end?: number; transcript?: string; cwd?: string; model?: string; prompt?: string }

export declare const PROMPT_CHARS: number
export declare const recordsDir: (root: string, session: string) => string
export declare const recordFile: (dir: string, session: string) => string
export declare const parentDir: (inherited: string | undefined, session: string) => string | undefined
export declare const promptHead: (text: string) => string
export declare const recordText: (record: Omit<ChildRecord, 'prompt'> & { prompt: string }) => string
export declare function parseRecord(source: string): ChildRecord | undefined
