import type { EngineInterface, Register } from 'claude-code'

import { io, saved } from './io'
import { handle } from './lib/events.mjs'
import { release } from './lib/te/events.mjs'

// `below` runs meanwhile: the hooks beneath, which wait on nothing here.
async function answer<Result extends object>($: EngineInterface, e: unknown, below: Promise<Result>) {
  const [under, answers] = await Promise.all([below, handle(e, io($))])
  // A session start's notices are said once ever, and a toast is gone in seconds.
  const isStart = (e as { hook_event_name?: string }).hook_event_name === 'SessionStart'
  for (const { notice } of answers) if (notice) isStart ? $.ui.log(notice) : $.ui.toast(notice)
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
  on('classic.Stop', ($, e, next) => answer($, e, next(e)))
  on('classic.UserPromptSubmit', ($, e, next) => answer($, e, next(e)))
  on('classic.SessionStart', ($, e, next) => answer($, e, next(e)))
  // TokenEconomizer's command beneath reads and writes the session's state.
  on('classic.SessionEnd', async ($, e, next) => { await release(e, io($)); await saved(); return next(e) })
}
