export declare const DAY_MS: number
export declare function isDue(facts: {
  entrypoint: string | undefined
  config: { installMethod?: unknown; autoUpdates?: unknown; autoUpdatesProtectedForNative?: unknown } | undefined
  settingsEnv: Record<string, unknown> | undefined
  env: Record<string, string | undefined>
  last: number | undefined
  now: number
}): boolean
