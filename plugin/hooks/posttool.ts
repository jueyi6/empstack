import type { ClassicResultOf, EngineInterface, Register } from 'claude-code'

import { io, saved } from './io'
import { flushQueue, postToolUse } from './lib/posttool.mjs'
import type { PostToolInput, PostToolResult } from './lib/posttool.mjs'
import { userPromptSubmit } from './lib/prompt.mjs'
import type { PromptInput } from './lib/prompt.mjs'
import { userPrompt } from './lib/te/events.mjs'


async function answer($: EngineInterface, e: unknown, below: Promise<ClassicResultOf['classic.PostToolUse']>) {
  const [under, mine] = await Promise.all([below, postToolUse(e as PostToolInput, io($)).catch((): PostToolResult => ({}))])
  if (mine.notice) $.ui.toast(mine.notice)
  return {
    ...under,
    ...(mine.context && { additionalContext: [...(under.additionalContext ?? []), mine.context] }),
    ...(mine.toolOutput !== undefined && { updatedToolOutput: mine.toolOutput }),
  }
}

// The queue goes to disk first: lib/te/events.mjs hands a prompt to the Python when calls are left in it.
async function prompted($: EngineInterface, e: unknown, below: Promise<ClassicResultOf['classic.UserPromptSubmit']>) {
  const input = e as PromptInput
  const at = io($)
  const checks: Promise<{ context?: string } | undefined>[] = [userPromptSubmit(input, at), Promise.all([flushQueue(at), saved()]).then(() => userPrompt(input, at))]
  const mine = checks.map(check => check.catch(error => void at.report('UserPromptSubmit', error)))
  const [under, ...results] = await Promise.all([below, ...mine])
  const notes = results.flatMap(result => result?.context ?? [])
  return notes.length > 0 ? { ...under, additionalContext: [...(under.additionalContext ?? []), ...notes] } : under
}

export const register = (on: Parameters<Register>[0]) => {
  on('classic.PostToolUse', ($, e, next) => answer($, e, next(e)))
  on('classic.PostToolUseFailure', async ($, e, next) => {
    const { updatedToolOutput: _, ...rest } = await answer($, e, next(e))
    return rest
  })
  // The calls waiting for TokenEconomizer's queue reach it before its hook commands, which run beneath.
  on('classic.SessionStart', async ($, e, next) => { await Promise.all([flushQueue(io($)), saved()]); return next(e) })
  on('classic.UserPromptSubmit', ($, e, next) => prompted($, e, next(e)))
  on('classic.Stop', async ($, e, next) => { await Promise.all([flushQueue(io($)), saved()]); return next(e) })
  on('classic.SessionEnd', async ($, e, next) => { await Promise.all([flushQueue(io($)), saved()]); return next(e) })
}
