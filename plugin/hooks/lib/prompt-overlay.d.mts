export type Patch = { at: string; lines: string[]; to: string | null; around?: string[]; if?: string[]; move?: { tool: string; text: string } }
export type Table = { captured?: string[]; patches: Patch[] }
export type Slot = { at: string; text: string; set: (text: string) => void }
export declare function promptTokens(body: object): number
export type Shrink = { system: [number, number]; tools: Record<string, [number, number]> }
export declare function shrinkOf(original: object, sent: object): Shrink
export type Seen = { fullest?: { size: number; saved: number }; main?: Shrink }
export declare function seenOf(seen: Seen, original: object, tabled: object, sent: object): Seen
export declare const WEAK_BELOW: number
export declare function sections(text: string): { title: string; text: string }[]
export declare function sha256(text: string): Promise<string>
export declare function slotsOf(body: object): Slot[]
export declare function aroundOf(lines: string[], hashes: string[], start: number, end: number): Promise<string>
export declare function matches(lines: string[], hashes: string[], patches: Patch[], present: Set<string>): Promise<{ start: number; end: number; patch: Patch }[]>
export declare function overlay<T extends object>(body: T, table: Table | undefined): Promise<{ body: T; applied: number }>
export declare function sendOverlaid<R extends object, Q>(send: (request: Q) => Promise<R>, original: Q, overlaid: Q, refused: () => void): Promise<R>
export type Rule = { find: string; replace: string }
export declare function parseRules(text: string): { rules: Rule[]; errors: string[] }
export declare function applyRules<T extends object>(body: T, rules: Rule[]): { body: T; applied: number }
export declare const RAISE_RULES: Rule[]
export declare function rulesFor(model: string | undefined): Rule[]
