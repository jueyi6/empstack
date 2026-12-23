import type { EngineInterface, ToolCallInput } from 'claude-code'

import { placesOf, report } from './config'
import { askJson, bytesFrom, io } from './io'
import { installsIn, malwareInstalled } from './lib/installs.mjs'
import { readLanguage } from './lib/language-names.mjs'
import { installDenial, wordsIn } from './lib/skill-report.mjs'

const LONGEST_MS = 20_000

// What stops a command that would install a package reported as malware. Where the lists do not answer it goes on: an outage must not stop all work.
export async function installRun($: EngineInterface, e: ToolCallInput) {
  const { command } = e as { command?: unknown }
  if (typeof command !== 'string') return
  const [cwd, { home }] = await Promise.all([$.session.cwd(), placesOf($)])
  const installs = installsIn(command, cwd, home ?? '', e.tool === 'PowerShell')
  if (!installs.length) return
  const words = wordsIn((await readLanguage(io($)))?.name)
  const lists = {
    // A lock file can be larger than one read gives.
    bytes: async (path: string) => {
      const stat = await $.fs.stat(path).catch(() => undefined)
      return stat && bytesFrom($, path, 0, stat.size)
    },
    exists: (path: string) => $.fs.exists(path).catch(() => false),
    fetchJson: (url: string, body?: unknown) => askJson($, url, body, 8_000),
  }
  const late = $.clock.sleep(LONGEST_MS).then(() => { throw new Error('no answer in time') })
  try {
    const malware = await Promise.race([malwareInstalled(installs, lists), late])
    if (!malware.length) return
    $.ui.toast(words.installStopped(malware.map(({ name, version }) => `${name}@${version}`).join(', ')))
    return installDenial(malware)
  } catch (error) {
    report($, 'skill security check', error)
    $.ui.toast(words.installUnasked)
  }
}
