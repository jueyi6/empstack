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

// The variables that lib/registries.mjs asks for. The engine takes only a name that is written out.
async function settingsIn($: EngineInterface) {
  const read = {
    npm_config_registry: $.env.get('npm_config_registry'),
    NPM_CONFIG_REGISTRY: $.env.get('NPM_CONFIG_REGISTRY'),
    npm_config_userconfig: $.env.get('npm_config_userconfig'),
    NPM_CONFIG_USERCONFIG: $.env.get('NPM_CONFIG_USERCONFIG'),
    npm_config_globalconfig: $.env.get('npm_config_globalconfig'),
    NPM_CONFIG_GLOBALCONFIG: $.env.get('NPM_CONFIG_GLOBALCONFIG'),
    pnpm_config_registry: $.env.get('pnpm_config_registry'),
    PNPM_CONFIG_REGISTRY: $.env.get('PNPM_CONFIG_REGISTRY'),
    YARN_NPM_REGISTRY_SERVER: $.env.get('YARN_NPM_REGISTRY_SERVER'),
    YARN_REGISTRY: $.env.get('YARN_REGISTRY'),
    BUN_CONFIG_REGISTRY: $.env.get('BUN_CONFIG_REGISTRY'),
    PIP_NO_INDEX: $.env.get('PIP_NO_INDEX'),
    PIP_INDEX_URL: $.env.get('PIP_INDEX_URL'),
    PIP_CONFIG_FILE: $.env.get('PIP_CONFIG_FILE'),
    PIPENV_PYPI_MIRROR: $.env.get('PIPENV_PYPI_MIRROR'),
    PIPENV_PIPFILE: $.env.get('PIPENV_PIPFILE'),
    PDM_PYPI_URL: $.env.get('PDM_PYPI_URL'),
    PDM_CONFIG_FILE: $.env.get('PDM_CONFIG_FILE'),
    VIRTUAL_ENV: $.env.get('VIRTUAL_ENV'),
    CONDA_PREFIX: $.env.get('CONDA_PREFIX'),
    CONDA_DEFAULT_ENV: $.env.get('CONDA_DEFAULT_ENV'),
    XDG_CONFIG_HOME: $.env.get('XDG_CONFIG_HOME'),
    UV_DEFAULT_INDEX: $.env.get('UV_DEFAULT_INDEX'),
    UV_INDEX: $.env.get('UV_INDEX'),
    UV_EXTRA_INDEX_URL: $.env.get('UV_EXTRA_INDEX_URL'),
    UV_INDEX_URL: $.env.get('UV_INDEX_URL'),
    UV_CONFIG_FILE: $.env.get('UV_CONFIG_FILE'),
  }
  const values = await Promise.all(Object.entries(read).map(async ([name, value]) => [name, await value.catch(() => undefined)] as const))
  return new Map<string, string | undefined>(values)
}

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
  let settings: ReturnType<typeof settingsIn> | undefined
  const { malware, unread, unasked, isAllOwn, isWslUnread, isEnvUnread, error } = await malwareInstalled(installs, {
    // A lock file can be larger than one read gives.
    bytes: async (path: string) => {
      const stat = await $.fs.stat(path).catch(() => undefined)
      return stat && bytesFrom($, path, 0, stat.size)
    },
    entries: (path: string) => $.fs.list(path).catch(() => []),
    exists: (path: string) => $.fs.exists(path).catch(() => false),
    fetchJson: (url: string, body?: unknown) => (body === undefined ? registries : osv).json(url, body),
    fetchText: registries.text,
    env: async (name: string) => (await (settings ??= settingsIn($))).get(name),
  }, home ?? '')
  if (error) report($, 'skill security check', error)
  if (malware.length) {
    $.ui.toast(words.installStopped(malware.map(({ name, version }) => `${name}@${version}`).join(', ')))
    return installDenial(malware)
  }
  if (isAllOwn) $.ui.toast(words.installOwn)
  if (isWslUnread) $.ui.toast(words.installWsl)
  if (isEnvUnread) $.ui.toast(words.installEnv)
  if (unread.length) $.ui.toast(words.installUnread(unread.join(', ')))
  if (unasked.length) $.ui.toast(words.installUnasked(unasked))
}
