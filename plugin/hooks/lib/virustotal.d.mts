export type Outside = { flagged: number; engines: number; ai: { verdict: string; analysis: string }[]; url?: string; heldBack?: string[] }
export type OutsideIo = {
  token: () => Promise<string | undefined>
  keepToken: (token: string) => Promise<unknown>
  fetch: (url: string, init: { method?: string; headers?: Record<string, string>; body?: string | { base64: string } }) => Promise<{ status: number; body?: any }>
  sleep: (ms: number) => Promise<unknown>
}
export function isShareable(file: { path: string; text?: string }): boolean
export function zip(files: { path: string; bytes: Uint8Array }[]): Uint8Array
export function scan(files: { path: string; bytes: Uint8Array }[], io: OutsideIo): Promise<Outside>
