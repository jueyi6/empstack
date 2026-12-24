import type { EngineInterface, ToolCallInput } from 'claude-code'

import { placesOf, report } from './config'
import { heldBack } from './guests'
import { asker, bytesFrom, io } from './io'
import { installsIn, malwareInstalled, mayInstall } from './lib/installs.mjs'
import { readLanguage } from './lib/language-names.mjs'
import { installDenial, wordsIn } from './lib/skill-report.mjs'

const ANSWER_MS = 8_000
// The registries get this long for all names, so that OSV is still asked about those they did answer on.
const REGISTRIES_MS = 12_000

// What stops a command that would install a package reported as malware. Where the lists do not answer it goes on, with a note: an outage must not stop all work.
export async function installRun($: EngineInterface, e: ToolCallInput) {
  const { command } = e as { command?: unknown }
  if (typeof command !== 'string' || !mayInstall(command)) return
  const [cwd, { home }] = await Promise.all([$.session.cwd(), placesOf($)])
  const installs = installsIn(command, cwd, home ?? '', e.tool === 'PowerShell')
  if (!installs.length) return
  const words = wordsIn((await readLanguage(io($)))?.name)
  if ((await heldBack($)) !== undefined) {
    $.ui.toast(words.installHeld)
    return
  }
  const registries = asker($, ANSWER_MS, REGISTRIES_MS)
  const osv = asker($, ANSWER_MS, REGISTRIES_MS + ANSWER_MS)
  const [npm, pip, uv] = await Promise.all([$.env.get('npm_config_registry'), $.env.get('PIP_INDEX_URL'), $.env.get('UV_DEFAULT_INDEX')].map(read => read.catch(() => undefined)))
  const { malware, unread, unasked, isAllOwn, error } = await malwareInstalled(installs, {
    // A lock file can be larger than one read gives.
    bytes: async (path: string) => {
      const stat = await $.fs.stat(path).catch(() => undefined)
      return stat && bytesFrom($, path, 0, stat.size)
    },
    exists: (path: string) => $.fs.exists(path).catch(() => false),
    fetchJson: (url: string, body?: unknown) => (body === undefined ? registries : osv).json(url, body),
    fetchText: registries.text,
    registries: { npm, PyPI: pip ?? uv },
  }, home ?? '')
  if (error) report($, 'skill security check', error)
  if (malware.length) {
    $.ui.toast(words.installStopped(malware.map(({ name, version }) => `${name}@${version}`).join(', ')))
    return installDenial(malware)
  }
  if (isAllOwn) $.ui.toast(words.installOwn)
  if (unread.length) $.ui.toast(words.installUnread(unread.join(', ')))
  if (unasked.length) $.ui.toast(words.installUnasked(unasked))
}
