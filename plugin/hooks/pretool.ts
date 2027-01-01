import type { EngineInterface, Register, ToolCallInput, ToolCallResult } from 'claude-code'

import { report } from './config'
import { io } from './io'
import { preToolUse } from './lib/pretool.mjs'
import { watched } from './memory'
import { guarded, saw } from './secret-masking'
import { board } from './switches'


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
    if (board.secretMasking !== 'off') {
      saw($, e)
      const refused = await guarded($, e).catch(error => void report($, 'secret masking', error, true))
      if (refused) return refused
    }
    const result = await check($, e).catch(error => {
      report($, 'PreToolUse', error, true)
      return {} as Awaited<ReturnType<typeof preToolUse>>
    })
    if (result.deny !== undefined) return { deny: result.deny }
    const memory = await watched($, e).catch(error => void report($, 'memory: a change', error))
    if (memory?.deny !== undefined) return { deny: memory.deny }
    passed(e)
    const reserved = Object.entries(e).filter(([key]) => RESERVED.has(key))
    const ran = await next(result.updatedInput === undefined ? e : ({ ...Object.fromEntries(reserved), ...result.updatedInput } as ToolCallInput))
    const out = answered(e, ran)
    const faults = await memory?.after().catch(error => void report($, 'memory: a change', error))
    const notes = [result.context, faults].filter(note => typeof note === 'string' && note !== '')
    return notes.length ? { ...out, context: [...(out.context ?? []), ...notes] } : out
  })
}
