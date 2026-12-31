import type { EngineInterface, Register, ToolCallInput, ToolCallResult } from 'claude-code'

import { report } from './config'
import { io } from './io'
import { preToolUse } from './lib/pretool.mjs'
import { changesPast, watched } from './memory'
import { heldBack, heldForPick, picked, touched } from './memory-give'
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
    // Before the checks: what they ask the person or say once would be lost with a call that is sent again.
    const early = await heldForPick($, e).catch(error => void report($, 'memory: pick', error))
    if (early) return { deny: early }
    if (board.secretMasking !== 'off') {
      saw($, e)
      const refused = await guarded($, e).catch(error => void report($, 'secret masking', error, true))
      if (refused) return refused
    }
    const past = await changesPast($, e).catch(error => void report($, 'memory: edits', error, true))
    if (past) return past
    const result = await check($, e).catch(error => {
      report($, 'PreToolUse', error, true)
      return {} as Awaited<ReturnType<typeof preToolUse>>
    })
    if (result.deny !== undefined) return { deny: result.deny }
    const held = await heldBack($, e).catch(error => void report($, 'memory: a command', error))
    // What the checks say once is said here, or the call sent again goes without it.
    if (held) return { deny: result.context ? `${held}\n${result.context}` : held }
    const about = await touched($, e).catch(error => void report($, 'memory: a file', error))
    const after = await watched($, e).catch(error => void report($, 'memory: edits', error))
    passed(e)
    const reserved = Object.entries(e).filter(([key]) => RESERVED.has(key))
    const ran = await next(result.updatedInput === undefined ? e : ({ ...Object.fromEntries(reserved), ...result.updatedInput } as ToolCallInput)).catch((error: unknown) => {
      about?.undo()
      throw error
    })
    const out = answered(e, ran)
    if (out.deny !== undefined) about?.undo()
    const unasked = await after?.().catch(error => void report($, 'memory: edits', error))
    const late = await picked($, e.agentId).catch(error => void report($, 'memory: pick', error))
    const notes = [result.context, out.deny === undefined && about?.note, unasked, late?.note].filter(note => typeof note === 'string' && note !== '')
    return notes.length ? { ...out, context: [...(out.context ?? []), ...notes] } : out
  })
}
