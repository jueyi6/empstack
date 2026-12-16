import type { Register } from 'claude-code'

// Saves the system prompt and tool list of each distinct model request shape (the main thread, a
// subagent, a side call) once per session, as the API receives them, to <project>/.request-captures/.
// Install it only while capturing: dev/tools/request-report.mjs reads what it saves.
const MAX = 8
const seen = new Set<string>()
const isMessages = (url: string, init?: { method?: string; body?: unknown }) =>
  (init?.method ?? 'GET').toUpperCase() === 'POST' && typeof init?.body === 'string' && /^https?:\/\/[^?#]*\/v1\/messages(?:[?#]|$)/.test(url)

export const register: Register = on => {
  on('http.fetch', async ($, e, next) => {
    if (seen.size >= MAX || next.origin?.plugin !== 'engine' || !isMessages(e.url, e.init)) return next(e)
    try {
      const body = JSON.parse(e.init!.body as string) as { model?: string; system?: unknown; tools?: unknown[] }
      const shape = `${body.model}:${JSON.stringify(body.system ?? '').length}:${body.tools?.length ?? 0}`
      if (!seen.has(shape)) {
        seen.add(shape)
        const at = new Date().toISOString().replace(/[:.]/g, '-')
        const dir = `${await $.session.cwd()}/.request-captures`
        await $.fs.write(`${dir}/request-${at}-${seen.size}.json`, JSON.stringify({ model: body.model, system: body.system, tools: body.tools }, null, 1))
      }
    } catch {
      // A capture that fails leaves the request as it was.
    }
    return next(e)
  })
}
