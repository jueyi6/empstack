import type { Register } from 'claude-code'

// Every change empstack makes to the tools the model sees. Claude Code loads
// one hooks module per plugin and refuses the whole plugin over a second one.

// Tools whose full schema every request carries, though few tasks call them.
// A deferred tool is listed by name and ToolSearch loads its schema when the
// model needs it. Claude Code defers most other tools itself and lists every
// deferred tool by name, so the model finds these without a note.
// Tokens each one saves per request, measured with `node tools/tool-cost.mjs`
// on Claude Code 2.1.332:
export const DEFER: (string | RegExp)[] = [
  'Artifact', // 12,616
  'PowerShell', // 3,870
  'Workflow', // 2,064
  'ScheduleWakeup', // 1,686
  'ReportFindings', // 906
  'ListAgents', // 642
  // The desktop app's own tools and servers, which it loads in full.
  'SearchPlugins',
  'SuggestPluginInstall',
  'SuggestSkills',
  /^mcp__Claude_Browser__/,
  /^mcp__visualize__/,
  /^mcp__claude-artifacts__/,
  // Claude Docs: its claude.ai connector name, and the desktop app's server id.
  /^mcp__(claude_ai_Claude_Docs|1a59c906-04da-521d-bda7-7f71b9f9e01c)__/,
  /^mcp__ccd_session__(dismiss_task|hand_off_to_session|mark_chapter|read_widget_context)$/,
  /^mcp__terminal__read_terminal$/,
]

// Whether DEFER names a tool, matched the way the `tool` filter matches.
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
