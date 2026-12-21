// The `/empstack:te-*` commands print a program's output, so a typed one is answered here, with no model request. Their skills
// stay for where the module does not run, and answer when `te` cannot start.
import type { Register } from 'claude-code'

import { report } from './config'
import { askTe } from './io'

const COMMANDS = { 'te-status': 'status', 'te-config': 'config', 'te-repos': 'repos', 'te-toolprune': 'toolprune', 'te-microskills': 'microskills' }

const words = (args: string) => [...args.matchAll(/"([^"]*)"|'([^']*)'|(\S+)/g)].map(([, double, single, bare]) => double ?? single ?? bare ?? '')

export const register = (on: Parameters<Register>[0]) => {
  for (const [skill, command] of Object.entries(COMMANDS))
    on('command.run', { command: `empstack:${skill}` }, async ($, e, next) => {
      try {
        const text = await askTe($, [command, ...words(e.args)])
        // The desktop app draws the answer as Markdown, which would join its lines.
        return { text: (await $.env.get('CLAUDE_CODE_ENTRYPOINT')) === 'claude-desktop' ? `\`\`\`\n${text}\n\`\`\`` : text }
      } catch (error) {
        report($, skill, error)
        return next(e)
      }
    })
}
