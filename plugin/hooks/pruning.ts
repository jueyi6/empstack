// Tool pruning in this session alone: each session answers from its own list, so no settings file changes under an open one.
import type { EngineInterface, Register } from 'claude-code'

import { report } from './config'
import { io } from './io'
import { handBack } from './lib/mcp-instructions.mjs'
import { NONE, broughtBack, show } from './lib/pruning.mjs'
import { leftOut } from './lib/te/events.mjs'

async function where($: EngineInterface) {
  const [session_id, cwd] = await Promise.all([$.session.id(), $.session.cwd()])
  return { session_id, cwd }
}
// Claude Code offers every tool of a request at once, some hundreds with a few MCP servers. Those that come while one asks share its answer.
let asked: ReturnType<typeof where> | undefined
function here($: EngineInterface) {
  asked ??= where($).finally(() => (asked = undefined))
  return asked
}
async function left($: EngineInterface) {
  return leftOut(await here($), io($))
}
function quietly($: EngineInterface) {
  return left($).catch(error => {
    report($, 'tool pruning', error)
    return NONE
  })
}

type Search = { matches?: readonly string[] }

async function back($: EngineInterface, e: { agentId?: string; query?: unknown; max_results?: unknown }, matches: readonly string[]) {
  const [list, input] = await Promise.all([left($), here($)])
  if (list.listed.length === 0) return undefined
  const { loads, lists } = broughtBack(list, e, matches, new Set((await $.tool.list()).map(tool => tool.name)))
  if (loads.length + lists.length === 0) return undefined
  await show(list, [...loads, ...lists], input, io($))
  $.ui.invalidate('tool.offer', e.agentId === undefined ? undefined : { agentId: e.agentId })
  return { loads, held: await handBack({ ...input, agent_id: e.agentId }, io($)) }
}

export const register = (on: Parameters<Register>[0]) => {
  // A call goes through: a session resumed from before the tool was pruned still lists it.
  on('tool.offer', { tool: /^mcp__/, for: 'list' }, async ($, e, next) => {
    const { listed, hidden } = await quietly($)
    if (hidden.has(e.tool)) return { isOffered: false }
    const offered = await next(e)
    // Without it a tool brought back waits for a compaction. The cache holds: the engine adds a deferred tool at the end.
    return listed.includes(e.tool) ? { ...offered, breakPromptCache: true } : offered
  })
  on('tool.describe', { tool: /^(?!mcp__)/ }, async ($, e, next) => {
    const described = await next(e)
    return (await quietly($)).folded.has(e.tool) ? { ...described, isDeferred: true } : described
  })
  // The search's own result carries the tools it brings back, and Claude Code loads them from it, so the model searches once.
  on('tool.call', { tool: ['ToolSearch'] }, async ($, e, next) => {
    const out = await next(e)
    if (out.deny !== undefined || out.isError) return out
    const result = out.result as Search
    const matches = result.matches ?? []
    const given = await back($, e as never, matches).catch(error => void report($, 'tool pruning', error))
    if (!given) return out
    return {
      ...out,
      ...(given.loads.length > 0 && { result: { ...result, matches: [...matches, ...given.loads] } as never }),
      ...(given.held && { context: [...(out.context ?? []), given.held] }),
    }
  })
}
