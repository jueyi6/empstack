export type McpIdle = { off: true; minutes?: never } | { minutes: number; off?: never }
export type Plan = { text: string; wrapped: string[]; unwrapped: string[] }
export type Places = { fixed: string[][]; scans: { dir: string[]; match: RegExp; parts: string[] }[] }
export declare const CONFIG_FILE: string
export declare const BACKUP_SUFFIX: string
export declare const NODE_FLAGS: readonly string[]
export declare function parseMcpIdle(value: unknown): McpIdle | null
export declare function mcpIdleName(setting: McpIdle): string
export declare function parseKeep(value: unknown): string[]
export declare function isWrapped(entry: unknown): boolean
export declare function parseConfig(text: string): unknown
export declare function planMcpIdle(text: string, value: string | McpIdle, opts: { proxyPath: string; node: string; keep?: string[] }): Plan | undefined
export declare function applyMcpIdle(text: string, value: string | McpIdle, opts: { proxyPath: string; node: string; keep?: string[] }): string | undefined
export declare function desktopConfigPlaces(opts: { env?: Record<string, string | undefined>; platform: string; home: string }): Places
export declare function findDesktopConfigs(opts: {
  env?: Record<string, string | undefined>
  platform: string
  home: string
  join: (...parts: string[]) => string
  list: (dir: string) => string[] | Promise<string[]>
  isFile: (path: string) => boolean | Promise<boolean>
}): Promise<string[]>
export declare function proxyParts(configDir: string): string[]
export declare function restartNote(changed: { wrapped: string[]; unwrapped: string[] }[], setting: McpIdle): string
