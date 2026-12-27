type Env = Record<string, string | undefined>

export declare function isAbsolute(path: string): boolean
export declare function wholePath(path: string, at: { cwd: string; home?: string; isWindows: boolean }): string
export declare function folded(path: string | undefined): string
export declare function within(dir: string | undefined, path: string | undefined): boolean
export declare function parent(dir: string): string
export declare function under(base: string, ...parts: string[]): string
export declare function homeOf(env: Env, isWindows: boolean): string | undefined
export declare function tempOf(env: Env, isWindows: boolean): string
export declare function claudeDir(env: Env, home: string | undefined): string | undefined
export declare function switchesFile(env: Env, home: string | undefined): string | undefined
export declare function overlayRulesFile(env: Env, home: string | undefined): string | undefined
export declare function secretsFile(env: Env, home: string | undefined): string | undefined
export declare function languageFile(env: Env, home: string | undefined): string | undefined
export declare function teHome(env: Env, home: string | undefined): string | undefined
export declare function isSet(value: unknown): boolean
export declare function activeTeHome(env: Env, home: string | undefined): string | undefined
export declare function stateRoot(env: Env, temp: string): string
