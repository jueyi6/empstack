import type { EngineInterface, Register, ToolCallInput, ToolCallResult } from 'claude-code'

import { expiredArchive, isArchive, restoreArchive } from './archive'
import { io } from './io'
import { ARCHIVE_REFUSAL } from './lib/archive-fork.mjs'
import { preToolUse } from './lib/pretool.mjs'


const RESERVED = new Set(['tool', 'tool_use_id', 'agentId', 'requestMeta', 'consent'])

async function check($: EngineInterface, e: ToolCallInput) {
  const [session_id, cwd, info, model] = await Promise.all([$.session.id(), $.session.cwd(), $.session.info(), $.session.model().catch(() => undefined)])
  const input = {
    model,
    tool_name: e.tool,
    tool_input: Object.fromEntries(Object.entries(e).filter(([key]) => !RESERVED.has(key))),
    tool_use_id: e.tool_use_id,
    session_id,
    cwd,
    transcript_path: info.transcriptPath,
    ...(e.agentId !== undefined && { agent_id: e.agentId }),
  }
  return preToolUse(input, io($))
}

// The engine takes one hook of a module for every tool, so `passed` sees each call this one lets through.
export const register = (
  on: Parameters<Register>[0],
  passed: (e: ToolCallInput) => void = () => undefined,
  answered: (e: ToolCallInput, out: ToolCallResult) => ToolCallResult = (e, out) => out,
) => {
  on('tool.call', async ($, e, next) => {
    if (isArchive(e.agentId)) return { deny: ARCHIVE_REFUSAL }
    const expired = e.tool === 'SendMessage' ? await expiredArchive($, (e as { to?: unknown }).to).catch(() => undefined) : undefined
    if (expired) return { deny: expired }
    if (e.tool === 'SendMessage') await restoreArchive($, (e as { to?: unknown }).to)
    const result = await check($, e).catch(() => ({}) as Awaited<ReturnType<typeof preToolUse>>)
    if (result.deny !== undefined) return { deny: result.deny }
    passed(e)
    const reserved = Object.entries(e).filter(([key]) => RESERVED.has(key))
    const out = answered(e, await next(result.updatedInput === undefined ? e : ({ ...Object.fromEntries(reserved), ...result.updatedInput } as ToolCallInput)))
    return result.context ? { ...out, context: [...(out.context ?? []), result.context] } : out
  })
}
