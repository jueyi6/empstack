export function isCount(url: string, init: { method?: string; body?: unknown } | undefined): boolean
export function guestTurns(): {
  fallsBackOn(agentId: string, model: string | undefined): void
  route(e: any, ways: { bridge: (company: 'gpt' | 'gemini') => Promise<{ port: number; token: string; reason?: undefined } | { reason: string }>; next: (e: any) => Promise<any>; toClaude: (e: any) => Promise<any>; named?: (company: 'gpt' | 'gemini') => string | undefined; isConnected?: (company: 'gpt' | 'gemini') => Promise<boolean> }): Promise<any>
  step(e: any, next: any, on: { canFall: boolean; onFall: (reason: string) => void; onMain?: (model: string) => unknown }): AsyncGenerator<any, any>
}
