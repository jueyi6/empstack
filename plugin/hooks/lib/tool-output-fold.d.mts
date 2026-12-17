export declare const MIN: number
export declare const PREFIX: string
export declare const BETA: string
export declare const NOTE_MIN: number
export declare function supports(model: unknown): boolean
export declare function fresh(
  body: unknown,
  options: { stubbed: ReadonlySet<string>; seen?: ReadonlyMap<string, string>; isExempt?: (id: string) => boolean },
): { id: string; text: string }[]
export declare function savedPath(dir: string, id: string): string
export declare function stub(body: unknown, dir: string, stubbed: ReadonlySet<string>): string[]
export declare function withBeta(headers: Record<string, string> | undefined, beta: string): Record<string, string>
export declare function readsSaved(input: unknown): boolean
export declare function logShaped(stdout: string): boolean
export declare function noteOf(stdout: string): string
export declare function isMessages(url: string, init: { method?: string; body?: unknown } | undefined): boolean
export type Tracker = {
  saw(e: { tool: string; tool_use_id?: string }): void
  seed(names: readonly string[]): void
  toSave(body: unknown, isOn: boolean): { id: string; text: string }[]
  saved(id: string): void
  shape(body: unknown, dir: string): boolean
  isBroken(): boolean
  refused(): void
  noted(e: { tool: string; agentId?: string }, stdout: unknown, isOn: boolean): string | undefined
}
export declare function tracker(): Tracker
