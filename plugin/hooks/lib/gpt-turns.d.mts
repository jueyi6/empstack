export function isCount(url: string, init: { method?: string; body?: unknown } | undefined): boolean
export function gptTurns(): {
  fallsBackOn(agentId: string, model: string | undefined): void
  route(e: any, ways: { bridge: () => Promise<{ port: number; token: string; reason?: undefined } | { reason: string }>; next: (e: any) => Promise<any>; toClaude: (e: any) => Promise<any> }): Promise<any>
  step(e: any, next: any, on: { canFall: boolean; onFall: (reason: string) => void; onMain?: (model: string) => unknown }): AsyncGenerator<any, any>
}
