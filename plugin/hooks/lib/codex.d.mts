type At = { windows: boolean; path: string | undefined; exists: (path: string) => Promise<boolean> }
export function findNode(at: At): Promise<string | undefined>
export function findCodex(at: At): Promise<{ program: string; login: string; reason?: undefined } | { program?: undefined; login?: undefined; reason: string }>
