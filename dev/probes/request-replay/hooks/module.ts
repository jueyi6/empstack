import type { Register } from 'claude-code'

// Replays a captured request shape: when <cwd>/.request-replay.json ({system, tools}, as dev/probes/request-capture
// saves them) exists, each model request goes out with that system prompt and those tools instead of its own, keeping
// its own billing header block and model; run with `--tools ""` so the engine has no tool to run whatever the model
// calls. `messages`, when given, replaces the conversation. Otherwise the first user message loses its
// <system-reminder> blocks (the CLI's deferred tool list, the user's CLAUDE.md), and `prelude`, when given, opens it in
// their place, standing in for the reminders the app sends there. Load it with --plugin-dir for `claude -p` runs that
// test how a model acts on an edited prompt; never install it.
const BILLING = 'x-anthropic-billing-header:'
const isMessages = (url: string, init?: { method?: string; body?: unknown }) =>
  (init?.method ?? 'GET').toUpperCase() === 'POST' && typeof init?.body === 'string' && /^https?:\/\/[^?#]*\/v1\/messages(?:[?#]|$)/.test(url)
type Block = { type?: string; text?: string }
const isBilling = (b: unknown) => typeof (b as Block)?.text === 'string' && (b as Block).text!.startsWith(BILLING)

export const register: Register = on => {
  on('http.fetch', async ($, e, next) => {
    if (next.origin?.plugin !== 'engine' || !isMessages(e.url, e.init)) return next(e)
    const replay = await $.fs
      .read(`${await $.session.cwd()}/.request-replay.json`)
      .then((t: string) => JSON.parse(t) as { system: Block[]; tools: unknown[]; prelude?: string; messages?: unknown[] })
      .catch(() => undefined)
    const body = JSON.parse(e.init!.body as string) as { system?: unknown; tools?: unknown[]; messages?: { role: string; content: unknown }[] }
    if (!replay) return next(e)
    const own = Array.isArray(body.system) ? body.system.filter(isBilling) : []
    const messages = [...(body.messages ?? [])]
    const first = messages[0]
    if (first?.role === 'user') {
      const content = (typeof first.content === 'string' ? [{ type: 'text', text: first.content }] : (first.content as Block[])).filter(
        b => !(b?.type === 'text' && b.text!.trimStart().startsWith('<system-reminder>')),
      )
      messages[0] = { ...first, content: [...(replay.prelude ? [{ type: 'text', text: replay.prelude }] : []), ...content] }
    }
    const out = { ...body, system: [...own, ...replay.system.filter(b => !isBilling(b))], tools: replay.tools, messages: replay.messages ?? messages }
    return next({ ...e, init: { ...e.init, body: JSON.stringify(out) } })
  })
}
