export declare const DAY_MS: number
export declare function engineIn(agent: string | undefined): string | undefined
export declare function isDue(facts: {
  entrypoint: string | undefined
  config: { installMethod?: unknown; autoUpdates?: unknown; autoUpdatesProtectedForNative?: unknown } | undefined
  settingsEnv: Record<string, unknown> | undefined
  env: Record<string, string | undefined>
  last: number | undefined
  now: number
  engine: string | undefined
  tried: string | undefined
}): boolean
export declare function failureIn(log: string | undefined): string | undefined
