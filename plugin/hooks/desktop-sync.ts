// The `mcp idle` switch, carried into the desktop app's MCP config files.
import type { EngineInterface } from 'claude-code'

import { configDir, readOr, report } from './config'
import {
  BACKUP_SUFFIX,
  findDesktopConfigs,
  isTemporaryNode,
  nodeCandidates,
  parseConfig,
  parseMcpIdle,
  pickNode,
  planMcpIdle,
  proxyParts,
  restartNote,
  tempDirsOf,
  wrappedNodes,
} from './lib/mcp-idle.mjs'
import type { Switchboard } from './lib/switchboard.mjs'
import { put } from './shared-files'
import { changeFiles } from './switches'

// At session start, the note for the first prompt asking for a desktop app restart.
let desktopNote = ''
// A sync this session changed a desktop config: the app needs a restart, even
// after a later sync that changed nothing.
export let isRestartDue = false

function isFileAt($: EngineInterface, path: string) {
  return $.fs.stat(path).then(stat => stat.kind === 'file', () => false)
}

// A node by absolute path, since a GUI app often lacks the shell's PATH: the first
// on PATH that is not temporary, else the file a temporary one (fnm's per-shell
// link) points to, else that temporary one.
async function findNode($: EngineInterface, isWindows: boolean, tempDirs: string[]) {
  const [path, fnmDir] = await Promise.all([$.env.get('PATH').then(async value => value || (await $.env.get('Path'))), $.env.get('FNM_DIR')])
  const found: string[] = []
  for (const node of nodeCandidates({ path: path ?? '', isWindows, fnmDir })) if (await isFileAt($, node)) found.push(node)
  const node = pickNode(found, tempDirs)
  if (node === undefined || !isTemporaryNode(node, tempDirs)) return node
  const real = await $.fs.stat(node, { resolve: true }).then(stat => stat.realPath, () => undefined)
  return real && !isTemporaryNode(real, tempDirs) && (await isFileAt($, real)) ? real : node
}

// Writes only a config whose text changes, after a one-time backup, and installs proxy.mjs outside the versioned plugin folder. An unparseable config is left alone.
export async function syncDesktop($: EngineInterface, read: Switchboard) {
  const desktopChanged: { path: string; wrapped: string[]; unwrapped: string[] }[] = []
  desktopNote = ''
  const setting = read.mcpIdle === undefined ? null : parseMcpIdle(read.mcpIdle)
  if (!setting) return
  const [dir, info, profile, home, appData, localAppData, xdg, temp, tmp, tmpdir] = await Promise.all([
    configDir($),
    $.session.info(),
    $.env.get('USERPROFILE'),
    $.env.get('HOME'),
    $.env.get('APPDATA'),
    $.env.get('LOCALAPPDATA'),
    $.env.get('XDG_CONFIG_HOME'),
    $.env.get('TEMP'),
    $.env.get('TMP'),
    $.env.get('TMPDIR'),
  ])
  const tempDirs = tempDirsOf({ TEMP: temp, TMP: tmp, TMPDIR: tmpdir })
  const isWindows = info.platform === 'windows'
  const homeDir = isWindows ? profile || home : home || profile
  if (!dir || !homeDir) return
  const slash = isWindows ? '\\' : '/'
  const join = (...parts: string[]) => parts.join(slash).replace(/[\\/]+/g, slash)
  const paths = await findDesktopConfigs({
    env: { APPDATA: appData, LOCALAPPDATA: localAppData, XDG_CONFIG_HOME: xdg },
    platform: info.platform,
    home: homeDir,
    join,
    list: folder => $.fs.list(folder).then(entries => entries.map(entry => entry.name), () => []),
    isFile: path => $.fs.stat(path).then(stat => stat.kind === 'file', () => false),
  })
  if (paths.length === 0) return
  const proxyPath = join(...proxyParts(dir))
  const node = setting.off ? '' : await findNode($, isWindows, tempDirs)
  if (node === undefined) return report($, 'mcp idle', new Error('no node on PATH to run the proxy'))
  if (!setting.off) {
    const source = await $.fs.read(`${$.plugin.root}/mcp-proxy/proxy.mjs`)
    if ((await readOr($, proxyPath)) !== source) await $.fs.write(proxyPath, source)
  }
  const planOf = async (path: string) => {
    const text = await readOr($, path)
    if (text === undefined) return undefined
    const liveNodes: string[] = []
    if (!setting.off) for (const wrappedNode of wrappedNodes(text)) if (await isFileAt($, wrappedNode)) liveNodes.push(wrappedNode)
    const plan = planMcpIdle(text, setting, { proxyPath, node, keep: read.mcpIdleKeep, liveNodes, tempDirs })
    if (!plan && parseConfig(text) === undefined) report($, 'mcp idle', new Error(`${path} does not parse as JSON; left alone`))
    return plan && { ...plan, was: text }
  }
  for (const path of paths) {
    try {
      if (!(await planOf(path))) continue
      // The app saves this file too, and so can another session.
      const plan = await changeFiles($, async () => {
        const plan = await planOf(path)
        if (!plan) return undefined
        const backup = `${path}${BACKUP_SUFFIX}`
        if (!(await $.fs.exists(backup).catch(() => true))) await put($, backup, undefined, plan.was)
        await put($, path, plan.was, plan.text)
        return plan
      })
      if (plan) desktopChanged.push({ path, wrapped: plan.wrapped, unwrapped: plan.unwrapped })
    } catch (error) {
      report($, 'mcp idle', error)
    }
  }
  desktopNote = restartNote(desktopChanged, setting)
  if (desktopChanged.length > 0) isRestartDue = true
}

export function takeDesktopNote() {
  const note = desktopNote
  desktopNote = ''
  return note
}
