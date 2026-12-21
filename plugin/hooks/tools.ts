import type { Register } from 'claude-code'

import { LOADED_IN_FULL } from './lib/pruning.mjs'

// Tools whose full schema every request carries though few tasks call them; a deferred tool is listed by name and ToolSearch loads it. Claude Code defers most others itself.
// Tokens each one saves per request, measured with `node dev/tools/tool-cost.mjs`
// on Claude Code 2.1.332:
export const DEFER: (string | RegExp)[] = [
  'Artifact', // 12,616
  'PowerShell', // 3,870
  'Workflow', // 2,064
  'ScheduleWakeup', // 1,686
  'ReportFindings', // 906
  'ListAgents', // 642
  'SearchPlugins',
  'SuggestPluginInstall',
  'SuggestSkills',
  'ReadNotifications', // desktop app; uncalled in 247 sessions over 14 days
  ...LOADED_IN_FULL,
]

export const defers = (name: string) => DEFER.some(m => (typeof m === 'string' ? m === name : m.test(name)))

// The desktop app's SendUserFile says its render display shows Mermaid, but the
// file pane previews only .md, .html, .htm, .svg, .jsx and .tsx files, so a .mmd
// file shows as plain text. The promise is in the display parameter, which
// tool.describe does not pass, so the note always goes on.
export const MERMAID_NOTE = ' A .mmd or .mermaid file shows as plain text, so draw a diagram as an .svg with the empstack:diagram skill.'

export const register: Register = on => {
  on('tool.describe', { tool: DEFER }, async ($, e, next) => ({ ...(await next(e)), isDeferred: true }))
  on('tool.describe', { tool: ['SendUserFile'] }, async ($, e, next) => {
    const described = await next(e)
    return { ...described, description: (described.description ?? '') + MERMAID_NOTE }
  })
}
