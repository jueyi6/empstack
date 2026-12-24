type At = { windows: boolean; path: string | undefined; exists: (path: string) => Promise<boolean> }
export function findNode(at: At): Promise<string | undefined>
export function isOurs(program: string | undefined, folder: string): boolean
type Places = { own: string; home: string | undefined; localAppData: string | undefined; list: (folder: string) => Promise<{ name: string }[]>; mtime: (path: string) => Promise<number>; version: (program: string) => Promise<string | undefined> }
export function findCodex(at: At & Places): Promise<{ program: string; reason?: undefined } | { program?: undefined; reason: string; isMissing: true }>
