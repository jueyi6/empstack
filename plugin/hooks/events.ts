import type { EngineInterface, Register } from 'claude-code'

import { io, saved } from './io'
import { handle } from './lib/events.mjs'
import { memoryIndex } from './memory-start'
import { turnTasks } from './running'

// `below` runs meanwhile: the hooks beneath, which wait on nothing here.
async function answer<Result extends object>($: EngineInterface, e: unknown, below: Promise<Result>) {
  const [under, answers] = await Promise.all([below, handle(e, { ...io($), memory: builtin => memoryIndex($, builtin, e as { agent_id?: string; agent_type?: string }) })])
  // A toast is gone in seconds. A session start's notices are said once, and both those and a lasting one ask the person to act.
  const isStart = (e as { hook_event_name?: string }).hook_event_name === 'SessionStart'
  for (const { notice, isLasting } of answers) if (notice) isStart || isLasting ? $.ui.log(notice) : $.ui.toast(notice)
  const contexts = answers.flatMap(({ context }) => context ?? [])
  const toolOutput = answers.find(answer => answer.toolOutput !== undefined)?.toolOutput
  return {
    ...under,
    ...(contexts.length > 0 && { additionalContext: [...((under as { additionalContext?: readonly string[] }).additionalContext ?? []), ...contexts] }),
    ...(toolOutput !== undefined && { updatedToolOutput: toolOutput }),
  }
}

// A turn of the main conversation begins with `text`.
export async function turnStarted($: EngineInterface, text: string) {
  const [session_id, { promptId }] = await Promise.all([$.session.id(), $.session.info()])
  await handle({ hook_event_name: 'TurnStart', session_id, prompt_id: promptId, prompt: text }, io($))
}

export const register = (on: Parameters<Register>[0]) => {
  on('classic.PostToolUse', ($, e, next) => answer($, e, next(e)))
  on('classic.PostToolUseFailure', ($, e, next) => answer($, e, next(e)))
  on('classic.SubagentStop', ($, e, next) => answer($, e, next(e)))
  on('classic.PreCompact', ($, e, next) => answer($, e, next(e)))
  on('classic.PostCompact', ($, e, next) => answer($, e, next(e)))
  on('classic.Stop', ($, e, next) => {
    void turnTasks($, e.background_tasks).catch(() => undefined)
    return answer($, e, next(e))
  })
  on('classic.UserPromptSubmit', ($, e, next) => answer($, e, next(e)))
  on('classic.SessionStart', ($, e, next) => answer($, e, next(e)))
  // Claude Code goes away after it, with whatever is not done by then.
  on('classic.SessionEnd', async ($, e, next) => { const result = await answer($, e, next(e)); await saved(); return result })
}
