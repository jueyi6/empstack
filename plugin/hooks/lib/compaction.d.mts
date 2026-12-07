export declare const CONTEXT_TOOL: string
export declare const COMPACTING: string
export declare function asksCompaction(line: unknown): boolean
export declare function windowOf(raw: string): number | 'default' | undefined
export declare function sizeNote(tokens: number | undefined, window: number): string
export declare const NEAR_NOTE: string
export declare const CHECKPOINT_NOTE: string
export declare function isHalf(tokens: number, window: number): boolean
export declare function isNear(tokens: number, window: number): boolean
export declare function mostOf(base: number, max: number): number
export declare function raiseNote(most: number, base: number): string
export declare function raiseFact(most: number, base: number): string
export declare function windowFrom(max: number, env: string | undefined, model: string, byModel: unknown, general: unknown): number
