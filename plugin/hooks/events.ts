import type { EngineInterface, Register } from 'claude-code'

import { io, saved } from './io'
import { handle } from './lib/events.mjs'
import { flushQueue } from './lib/posttool.mjs'

// `below` runs meanwhile: the hooks beneath, which wait on nothing here.
async function answer<Result extends object>($: EngineInterface, e: unknown, below: Promise<Result>) {
  const [under, answers] = await Promise.all([below, handle(e, io($))])
  for (const { notice } of answers) if (notice) $.ui.toast(notice)
  const contexts = answers.flatMap(({ context }) => context ?? [])
  const toolOutput = answers.find(answer => answer.toolOutput !== undefined)?.toolOutput
  return {
    ...under,
    ...(contexts.length > 0 && { additionalContext: [...((under as { additionalContext?: readonly string[] }).additionalContext ?? []), ...contexts] }),
    ...(toolOutput !== undefined && { updatedToolOutput: toolOutput }),
  }
}

export const register = (on: Parameters<Register>[0]) => {
  on('classic.PostToolUse', ($, e, next) => answer($, e, next(e)))
  on('classic.PostToolUseFailure', ($, e, next) => answer($, e, next(e)))
  on('classic.SubagentStop', ($, e, next) => answer($, e, next(e)))
  on('classic.PreCompact', ($, e, next) => answer($, e, next(e)))
  on('classic.PostCompact', ($, e, next) => answer($, e, next(e)))
  // The calls waiting for TokenEconomizer's queue reach it before its hook commands, which run beneath.
  on('classic.SessionStart', async ($, e, next) => { await Promise.all([flushQueue(io($)), saved()]); return next(e) })
  on('classic.UserPromptSubmit', ($, e, next) => { const below = next(e); return saved().then(() => answer($, e, below)) })
  on('classic.Stop', async ($, e, next) => { await Promise.all([flushQueue(io($)), saved()]); return next(e) })
  on('classic.SessionEnd', async ($, e, next) => { await Promise.all([flushQueue(io($)), saved()]); return next(e) })
}
