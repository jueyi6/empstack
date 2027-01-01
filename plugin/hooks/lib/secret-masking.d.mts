export type Rules = { files: string[]; items: string[]; pasted: string[]; count: number; lines: string[] }
type Kind = 'file' | 'dir' | 'other'
type Files = {
  stat(path: string): Promise<{ mtimeMs?: number; size: number; kind: Kind } | undefined>
  read(path: string, size: number): Promise<Uint8Array>
  list(path: string): Promise<{ name: string; kind: Kind; isLink?: boolean }[]>
}
export declare const MARK: string
export declare const RULES_NAME: string
export declare const TEMPLATE: Record<'English' | 'Korean', string>
export type Says = Record<'unknown' | 'yes' | 'no', string> &
  Record<'ask' | 'gone' | 'listUnread' | 'listLost' | 'heldBack', (what: string) => string> & { everything(count: number): string; fewer(count: number, path: string): string }
export declare const SAYS: Record<'English' | 'Korean', Says>
type Where = { root: string; home?: string; isWindows: boolean }
type Call = { tool_name: string; tool_input?: Record<string, any> }
type Lists = { rulesFiles: string[]; whole: (path: string, cwd?: string) => string }
export declare function wholeOf(path: string, where: Where, cwd?: string): string
export declare function quoted(text: string): string
export declare function isModelCall(url: string, init: unknown): boolean
export declare function parseRules(text: string | undefined): Rules
export declare function valuesOf(text: string, path?: string, places?: Set<string>, head?: string): { values: Set<string>; pairs: Map<string, string> }
export declare function masker(fs: Files): {
  troubles(language?: 'English' | 'Korean'): string[]
  saw(call: { tool: string; tool_use_id?: string; [input: string]: unknown }): void
  mask(body: any, rules: Rules, where: Where): Promise<any>
}
type Read = (path: string) => Promise<string | null | undefined>
export declare function dropped(input: Call, at: Lists, read: Read): Promise<string[] | undefined>
export declare function guard(
  input: Call,
  at: Lists & { switchesFile: string | undefined; rules: () => Promise<Rules> },
  io: { read: Read; ask(what: string): Promise<boolean>; cwd?(): Promise<string | undefined> },
  says?: Says,
): Promise<{ deny: string } | undefined>
