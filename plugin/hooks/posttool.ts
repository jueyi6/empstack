import type { ClassicResultOf, EngineInterface, Register } from 'claude-code'

import { io } from './io'
import { flushQueue, postToolUse } from './lib/posttool.mjs'
import type { PostToolInput, PostToolResult } from './lib/posttool.mjs'


async function answer($: EngineInterface, e: unknown, below: Promise<ClassicResultOf['classic.PostToolUse']>) {
  const [under, mine] = await Promise.all([below, postToolUse(e as PostToolInput, io($)).catch((): PostToolResult => ({}))])
  if (mine.notice) $.ui.toast(mine.notice)
  return {
    ...under,
    ...(mine.context && { additionalContext: [...(under.additionalContext ?? []), mine.context] }),
    ...(mine.toolOutput !== undefined && { updatedToolOutput: mine.toolOutput }),
  }
}

export const register = (on: Parameters<Register>[0]) => {
  on('classic.PostToolUse', ($, e, next) => answer($, e, next(e)))
  on('classic.PostToolUseFailure', async ($, e, next) => {
    const { updatedToolOutput: _, ...rest } = await answer($, e, next(e))
    return rest
  })
  // The calls waiting for TokenEconomizer's queue reach it before its hook commands, which run beneath.
  on('classic.SessionStart', async ($, e, next) => { await flushQueue(io($)); return next(e) })
  on('classic.UserPromptSubmit', async ($, e, next) => { await flushQueue(io($)); return next(e) })
  on('classic.Stop', async ($, e, next) => { await flushQueue(io($)); return next(e) })
  on('classic.SessionEnd', async ($, e, next) => { await flushQueue(io($)); return next(e) })
}
