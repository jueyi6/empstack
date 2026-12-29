export const MAIN: string
export function isCount(url: string, init: { method?: string; body?: unknown } | undefined): boolean
export function guestTurns(): {
  fallsBackOn(agentId: string, model: string | undefined): void
  route(e: any, ways: { bridge: (company: 'gpt' | 'gemini', request: { model: string; id: string }) => Promise<{ port: number; token: string; adds?: object; reason?: undefined } | { reason: string }>; next: (e: any) => Promise<any>; toClaude: (e: any) => Promise<any>; named?: (company: 'gpt' | 'gemini') => string | undefined; isConnected?: (company: 'gpt' | 'gemini', model: string) => Promise<boolean> }): Promise<any>
  step(e: any, next: any, on: { canFall: boolean; onFall: (reason: string) => void; onMain?: (model: string) => unknown }): AsyncGenerator<any, any>
}
