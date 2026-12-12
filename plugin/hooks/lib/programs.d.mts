type How = { windows: boolean; path?: string; exists(path: string): Promise<boolean> }

export declare function findGit(how: How): Promise<string | undefined>
export declare function findShell(how: How & { gitBash?: string }): Promise<string | undefined>
