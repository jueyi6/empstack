export function readRuns(command: string, cwd: string, home: string, isPowerShell?: boolean, claudeDir?: string): { skills: string[]; handed: string[]; fresh: string[]; sought: string[] }
export function skillsRun(command: string, cwd: string, home: string, isPowerShell?: boolean, claudeDir?: string): string[]
export function holding(dirs: string[], names: string[], list: (dir: string) => Promise<{ name: string; kind: string }[]>): Promise<string[]>
export function fits(name: string, pattern: string, isFile?: boolean): boolean
export function elsewhere(path: string, cwd: string): Iterable<string>
