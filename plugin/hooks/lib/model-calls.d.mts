export declare const PICK_MODEL: string
export declare const isAboveHaiku: (model: string) => boolean
export declare function modelCalls(tool: string, command: unknown): { model: string | undefined; effort: string | undefined }[]
export declare function runSession(tool: string, command: unknown): string | undefined
export declare function withSessionId(tool: string, command: unknown, id: string): string | undefined
