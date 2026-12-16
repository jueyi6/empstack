export type Table = { captured?: string[]; entries: Record<string, string> }
export declare function sections(text: string): { title: string; text: string }[]
export declare function sha256(text: string): Promise<string>
export declare function trim<T extends object>(body: T, table: Table | undefined): Promise<{ body: T; applied: number; candidates: number }>
export declare function sendTrimmed<R extends object, Q>(send: (request: Q) => Promise<R>, original: Q, trimmed: Q, refused: () => void): Promise<R>
