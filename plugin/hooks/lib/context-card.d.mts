export type Light = 'loaded' | 'listed' | 'waiting'
export type GroupName = 'skills' | 'plugins' | 'mcp' | 'agents' | 'system' | 'memory'
export type Kid = { label: string; tokens: number; isLoaded: boolean; bare?: true }
export type Cut = { key: string; name: string; tokens: number; kind: 'used' | 'deferred' }
export type Row = { group: GroupName; label: string; id?: string; labelKey?: 'systemTools' | 'systemToolsDeferred' | 'other'; tokens: Record<Light, number>; kids?: Kid[] }
export type Reading = { cuts: Cut[]; rows: Row[] }
export type Hidden = { count: number; items: { name: string; count: number }[] }
export type Announced = { carry: string; names: Set<string>; hidden: Set<string> }
export type SystemNames = { loaded: string[]; waiting: string[] }
export type Line =
  | { kind: 'cut'; key: string; name: string; tokens: number; was?: number; overlay?: number; isDeferred: boolean; tail: string }
  | { kind: 'light'; light: Light; count: number; tokens: number; isOpen: boolean }
  | { kind: 'group'; light: Light; group: GroupName; count: number; tokens: number; isOpen: boolean }
  | { kind: 'item'; light: Light; group: GroupName; label: string; labelKey?: Row['labelKey']; tokens: number; was?: number; overlay?: number }
  | ({ kind: 'kid'; light: Light } & Kid)
  | { kind: 'more'; under: 'items' | 'kids'; count: number }
  | { kind: 'hidden'; count: number; isOpen: boolean }
  | { kind: 'hiddenItem'; name: string; count: number }
export declare const LIGHTS: Light[]
export declare const GROUPS: GroupName[]
export declare const DEFAULT_OPEN: string[]
export declare const EVERY_KEY: string[]
export declare const MAX_ROWS: number
export declare const MAX_KIDS: number
export declare function sizeText(n: number): string
export declare function fillOf(tokens: number | undefined, point: number): string
export declare function levelOf(tokens: number | undefined, point: number): 'low' | 'half' | 'near'
export declare function readingOf(breakdown: unknown, names?: SystemNames): Reading
export declare function overlaidBreakdown<B>(breakdown: B, shrink: import('./prompt-overlay.mjs').Shrink | undefined): { breakdown: B; overlay: Map<string, number> }
export declare function startOf(reading: Reading): Map<string, number> | undefined
export declare function linesOf(input: { reading: Reading; hidden?: Hidden; start?: Map<string, number>; opened: ReadonlySet<string>; detail: boolean; point: number; overlay?: Map<string, number> }): Line[]
export declare function announce(state: Announced, chunk: string): void
export declare function systemNames(tools: { name: string; mcp: boolean }[], state: Announced): SystemNames
export declare function hiddenTools(deny: unknown): Hidden
