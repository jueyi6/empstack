type At = { windows: boolean; path: string | undefined; exists: (path: string) => Promise<boolean> }
export function findNode(at: At): Promise<string | undefined>
export function findCodex(at: At & { own: string }): Promise<{ program: string; reason?: undefined } | { program?: undefined; reason: string; isMissing: true }>
