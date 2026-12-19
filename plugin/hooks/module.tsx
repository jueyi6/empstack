// Claude Code supplies the 'claude-code' types when it loads this module; no .d.ts for them exists on disk.
// Learn the module API from the built-in plugin-authoring skill and the code here. Searching the disk finds nothing.
import type { AgentInfo, AgentSpawnInput, EngineInterface, Register } from 'claude-code'

import { START as START_SESSION, firstPrompt, lateNotes, raisedStart } from './raise'
import { withoutPruned } from './auto-mode-rules'
import { updateCli } from './cli-update'
import { act, autocompact, begin, carry, compacted, contextNow, request, restarted, sessionAutocompact, setSessionAutocompact, sizeOf, stepSize, summaryOf } from './compaction'
import type { Request } from './compaction'
import { configDir, languageFile, report, stateRoot, switchesFile } from './config'
import { register as events } from './events'
import { parentDir, parseRecord, recordFile, recordText, recordsDir } from './lib/child-runs.mjs'
import type { ChildRecord } from './lib/child-runs.mjs'
import { CONTEXT_TOOL_DESCRIPTION, windowOf } from './lib/compaction.mjs'
import { COPIED, agentFile } from './lib/agent-file.mjs'
import { isWorker, workerBrief, workerContract } from './lib/contract.mjs'
import { syncHub, withAutocompactLine, withLine, withoutLine } from './lib/hub.mjs'
import {
  BACKUP_SUFFIX,
  findDesktopConfigs,
  format,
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
import { DEFAULT_OPEN, EVERY_KEY, announce, fillOf, hiddenTools, levelOf, linesOf, overlaidBreakdown, readingOf, sizeText, startOf, systemNames } from './lib/context-card.mjs'
import type { GroupName, Hidden, Light, Line, SystemNames } from './lib/context-card.mjs'
import { holdBack } from './lib/mcp-instructions.mjs'
import { modelCalls, runPrompt, runSession } from './lib/model-calls.mjs'
import { findRunTranscript, runTranscript, transcriptTokens } from './lib/run-tokens.mjs'
import { foldedListing, recordCall, recordSession, skillsDir } from './lib/skill-listing.mjs'
import { isHeadless } from './lib/te/config.mjs'
import { PLAN_TOOLS, planItems } from './lib/plan.mjs'
import { STAGES } from './lib/stages.mjs'
import { withShape } from './lib/summary.mjs'
import { TIPS } from './lib/tips.mjs'
import { CLAUDE_CALLS, WORKER, agentSize, autocompactValue, isAgentTypeName, isSeat, parseSwitches, sizeName, valueFor } from './lib/switchboard.mjs'
import type { Model, Switchboard } from './lib/switchboard.mjs'
import {
  LABELS,
  PLAYBOOKS,
  agentLine,
  agentNumbers,
  answered,
  calledTool,
  childRan,
  childrenStopped,
  foldStep,
  IDLE_MIN_TOKENS,
  catalogOf,
  compactionOf,
  labelsFor,
  listedEffort,
  listedUsage,
  measuredStart,
  newTurn,
  note,
  notified,
  planned,
  ranClaude,
  readKey,
  replay,
  reported,
  isFolded,
  runLine,
  skillKey,
  spawned,
  switchesOf,
  unseen,
  viewOf,
} from './panel'
import type { Agent, AgentStatus, CacheTtl, Catalog, Compaction, Entry, Group, List, Listed, Mark, StepStatus, Tally, SwitchEdit, SwitchRow, SwitchesView, Uncopied } from './panel'
import { io } from './io'
import { under } from './lib/paths.mjs'
import { readsOwnSkills } from './lib/own-files.mjs'
import { isEmpstackSession } from './lib/pretool.mjs'
import { register as pretool } from './pretool'
import { folded, saw, withNote } from './tool-output-fold'
import { forgetRules, overlaid, overlayHealth, overlayShrink } from './prompt-overlay'
import { isMessages } from './lib/tool-output-fold.mjs'
import { register as tools } from './tools'

const PANE = 'empstack'
const COMMAND = 'empstack-sidebar'
const LEGACY_COMMAND = 'empstack-panel'
const AUTOCOMPACT = 'empstack-adaptive-autocompact'
const LEGACY_AUTOCOMPACT = 'empstack-session-autocompact'
// The Switches name column in cells, indent included: the longest name with its colon and a space. The size groups indent 4.
const SIZE_GROUPS: ReadonlySet<string> = new Set(['autocompact', 'subagent'])
const switchNameWidth = (switches: SwitchesView) =>
  Math.max(
    ...Object.entries(switches).flatMap(([group, rows]) =>
      [rows].flat().flatMap(row => (typeof row === 'object' && row ? [(SIZE_GROUPS.has(group) ? 4 : 2) + row.name.length + 2] : [])),
    ),
  )
// Theme keys: green is done, yellow is now, red failed; a mark with no color is waiting and draws dim.
const DONE = 'success'
const NOW = 'warning'
const FAILED = 'error'
const HEAD = 'suggestion'
const TRACK = 'subtle'
// Rows Claude Code applies from settings.json, apart from the switchboard's.
const CLAUDE = 'claude'
// A square in Claude's color, in the inset before a name, marks a setting Claude Code applies from settings.json.
const SQUARE = 2
const VALUE = DONE
const SIZE_WIDTH = { terminal: 5, other: 9 }
const SUBMIT_WIDTH = 8
const MAIN_STAGES = STAGES.filter(stage => stage !== 'Any stage')
type Marked = { mark: string; color?: string }
const MARK: Record<Mark, Marked> = { active: { mark: '● ', color: NOW }, used: { mark: '✓ ', color: DONE }, idle: { mark: '  ' } }
const STATUS: Record<AgentStatus, Marked> = {
  running: { mark: '● ', color: NOW },
  completed: { mark: '✓ ', color: DONE },
  failed: { mark: '✗ ', color: FAILED },
  stopped: { mark: '✗ ', color: FAILED },
}
const STEP: Record<StepStatus | 'outline', Marked> = {
  completed: { mark: '✓ ', color: DONE },
  in_progress: { mark: '● ', color: NOW },
  pending: { mark: '○ ' },
  outline: { mark: '· ' },
}

type Fold = Group | 'all'

const LISTED: Record<AgentInfo['status'], AgentStatus> = {
  pending: 'running',
  running: 'running',
  waiting: 'running',
  idle: 'running',
  completed: 'completed',
  failed: 'failed',
  killed: 'stopped',
}

let catalog: Catalog = new Map()
let labels = LABELS.English
const seen = unseen()
// Opened once per load, so a sidebar the person closed stays closed.
let isOpened = false
let board = parseSwitches('')
let boardPath: string | undefined
let boardText: string | undefined
let settingsPath: string | undefined
let hubPath: string | undefined
let started = board
let isSidebarOn = true
let isAdaptive = false
const unfolded = new Set<Fold>()
const folds = new Map<List, boolean>()
// Steps whose older finished subagents are open.
const openSteps = new Set<string>()
// The context card's breakdown costs a local count (about 100 ms on 2.1.346), so it is read again only after the engine measures the session.
let measured = 0
let parts: { at: number; breakdown: unknown; hidden: Hidden } | undefined
// Built-in tool names, read only while Detail is on and the breakdown lists none. Each read waits for the
// one before it, so overlapping renders never read the same part of the transcript twice.
let builtins: { at: number; names: Promise<SystemNames | undefined> } | undefined
// What each number held at the session's first reading, for `A → B`.
let firstReading: Map<string, number> | undefined
let opened = new Set<string>(DEFAULT_OPEN)
let detail = false
const announced = { path: '', offset: 0, carry: '', names: new Set<string>(), hidden: new Set<string>() }
const CHUNK = 1024 * 1024
const LEVEL = { low: DONE, half: NOW, near: FAILED }
const LIGHT: Record<Light, { dot: string; color: string }> = { loaded: { dot: '🟡', color: NOW }, listed: { dot: '🔵', color: HEAD }, waiting: { dot: '⚪', color: 'inactive' } }
const GROUP_LABEL: Record<GroupName, keyof typeof labels> = { skills: 'skills', plugins: 'plugins', mcp: 'mcp', agents: 'agentTypes', system: 'system', memory: 'memory' }
const CUT_LABEL: Record<string, keyof typeof labels> = { messages: 'messages', system_prompt: 'systemPrompt', mcp_instructions: 'mcpInstructions' }

// The transcript's deferred-tool announcements, read from where the last read stopped.
async function builtinNames($: EngineInterface): Promise<SystemNames> {
  const { transcriptPath } = await $.session.info()
  const fresh = { offset: 0, carry: '', names: new Set<string>(), hidden: new Set<string>() }
  if (announced.path !== transcriptPath) Object.assign(announced, { path: transcriptPath, ...fresh })
  const { size } = await $.fs.stat(transcriptPath)
  if (size < announced.offset) Object.assign(announced, fresh)
  while (announced.offset < size) {
    const chunk = await $.fs.read(transcriptPath, { offset: announced.offset, length: CHUNK })
    announced.offset = Math.min(announced.offset + CHUNK, size)
    announce(announced, chunk)
  }
  return systemNames(await $.tool.list(), announced)
}

// undefined when there is none, null when it is there and cannot be read, which is logged.
async function textOf($: EngineInterface, path: string): Promise<string | undefined | null> {
  try {
    return await $.fs.read(path)
  } catch (error) {
    if (!(await $.fs.exists(path).catch(() => true))) return undefined
    report($, `read ${path}`, error)
    return null
  }
}

// For a file whose failed read counts as none.
const readOr = async ($: EngineInterface, path: string | undefined) => (path === undefined ? undefined : ((await textOf($, path)) ?? undefined))

async function configs($: EngineInterface) {
  const [dir, board, language] = await Promise.all([configDir($), switchesFile($), languageFile($)])
  boardPath = board
  settingsPath = dir && `${dir}/settings.json`
  hubPath = dir && `${dir}/empstack/hub.json`
  return Promise.all([readOr($, language), readOr($, boardPath)])
}

// Settings go first and the record last, so a write that fails leaves the
// record behind and the next sync tries again. One that cannot be read skips the sync.
async function syncAutocompact($: EngineInterface, text: string | undefined): Promise<string | undefined> {
  if (text === undefined || boardPath === undefined || settingsPath === undefined || hubPath === undefined) return text
  const [settings, hub] = await Promise.all([textOf($, settingsPath), textOf($, hubPath)])
  const out = settings === null || hub === null ? undefined : syncHub({ board: text, settings, hub })
  if (!out) return text
  if (out.settings !== undefined) await $.fs.write(settingsPath, out.settings)
  if (out.board !== undefined) await $.fs.write(boardPath, out.board)
  if (out.hub !== undefined) await $.fs.write(hubPath, out.hub)
  return out.board ?? text
}

// settings.json is read only when the switchboard text changed, so an unchanged one costs one read.
// A switchboard that cannot be read keeps the one read last.
async function reread($: EngineInterface) {
  if (boardPath === undefined) await configs($)
  const read = boardPath === undefined ? undefined : await textOf($, boardPath)
  if (read === null) return false
  boardText = read === boardText ? read : await syncAutocompact($, read).catch(() => read)
  return seeBoard(parseSwitches(boardText ?? ''))
}

function seeBoard(read: Switchboard) {
  const isChanged = JSON.stringify(switchesOf(read)) !== JSON.stringify(switchesOf(board))
  board = read
  return isChanged
}

const loadCatalog = async ($: EngineInterface) => {
  const root = $.plugin.root
  const [entry, folders, playbooks] = await Promise.all([
    $.fs.read(`${root}/skills/empstack/SKILL.md`),
    $.fs.list(`${root}/skills`),
    $.fs.list(`${root}/${PLAYBOOKS}`).then(files =>
      Promise.all(
        files
          .filter(f => f.kind === 'file' && f.name.endsWith('.md'))
          .map(async f => [f.name.slice(0, -'.md'.length), await $.fs.read(`${root}/${PLAYBOOKS}/${f.name}`)] as const),
      ),
    ),
  ])
  catalog = catalogOf(entry, folders.filter(f => f.kind === 'dir').map(f => f.name), new Map(playbooks))
}

// Apart from the catalog, so a skill or playbook that fails to read costs only the list.
const loadConfigs = async ($: EngineInterface) => {
  const [settings, text] = await configs($)
  labels = labelsFor(settings)
  boardText = text
  board = parseSwitches(text ?? '')
  started = board
  isSidebarOn = board.sidebar !== 'off'
  isAdaptive = board.adaptiveAutocompact === 'on'
}

// Claude Code's prompt cache time, read at session start and at every prompt. Unset, a session gets 1h and subagents 5m (1h with ENABLE_PROMPT_CACHING_1H).
let cacheTtl: CacheTtl = { main: '1h', sub: '5m' }
// Days Claude Code keeps this computer's transcripts (cleanupPeriodDays); unset, 30.
let keptDays = 30
const readKeptDays = async ($: EngineInterface): Promise<boolean> => {
  const value: unknown = await $.settings.read({ key: 'cleanupPeriodDays' }).catch(() => undefined)
  const before = keptDays
  keptDays = typeof value === 'number' ? value : 30
  return keptDays !== before
}
const readCacheTtl = async ($: EngineInterface): Promise<boolean> => {
  const [force, one, main, sub, mainSet, subSet, block] = await Promise.all([
    $.env.get('FORCE_PROMPT_CACHING_5M'),
    $.env.get('ENABLE_PROMPT_CACHING_1H'),
    $.env.get('CLAUDE_CODE_PROMPT_CACHE_TTL'),
    $.env.get('CLAUDE_CODE_SUBAGENT_PROMPT_CACHE_TTL'),
    $.settings.read({ key: 'promptCacheTtl' }).catch(() => undefined),
    $.settings.read({ key: 'subagentPromptCacheTtl' }).catch(() => undefined),
    $.settings.read({ key: 'env' }).catch(() => undefined) as Promise<Record<string, unknown> | undefined>,
  ])
  const valid = (value: unknown) => (value === '5m' || value === '1h' ? value : undefined)
  // An env var that settings.json's env block holds is edited there; one from the shell cannot be.
  const inFile = (name: string) => block !== undefined && block !== null && name in block
  const before = JSON.stringify(cacheTtl)
  cacheTtl = force
    ? { main: '5m', sub: '5m', isMainSet: true, isSubSet: true }
    : {
        main: valid(block?.CLAUDE_CODE_PROMPT_CACHE_TTL) ?? valid(main) ?? valid(mainSet) ?? '1h',
        sub: valid(block?.CLAUDE_CODE_SUBAGENT_PROMPT_CACHE_TTL) ?? valid(sub) ?? valid(subSet) ?? (one ? '1h' : '5m'),
        isMainSet: valid(main) !== undefined && !inFile('CLAUDE_CODE_PROMPT_CACHE_TTL'),
        isSubSet: valid(sub) !== undefined && !inFile('CLAUDE_CODE_SUBAGENT_PROMPT_CACHE_TTL'),
      }
  return JSON.stringify(cacheTtl) !== before
}

// Claude Code's auto-compact and idle compaction settings, and the env switches over them; an env var settings.json's env block holds is read there, as for the cache time.
let compaction: Compaction = compactionOf(undefined, undefined, {})
const readCompaction = async ($: EngineInterface): Promise<boolean> => {
  const [auto, idle, block, disable, disableAuto, minTokens] = await Promise.all([
    $.settings.read({ key: 'autoCompactEnabled' }).catch(() => undefined),
    $.settings.read({ key: 'idleCompaction' }).catch(() => undefined),
    $.settings.read({ key: 'env' }).catch(() => undefined) as Promise<Record<string, unknown> | undefined>,
    $.env.get('DISABLE_COMPACT'),
    $.env.get('DISABLE_AUTO_COMPACT'),
    $.env.get('CLAUDE_CODE_IDLE_COMPACT_MIN_TOKENS'),
  ])
  const shell: Record<string, unknown> = { DISABLE_COMPACT: disable, DISABLE_AUTO_COMPACT: disableAuto, CLAUDE_CODE_IDLE_COMPACT_MIN_TOKENS: minTokens }
  const env = Object.fromEntries(Object.entries(shell).map(([name, value]) => [name, block?.[name] ?? value]))
  const before = JSON.stringify(compaction)
  const inFile = block !== undefined && block !== null && 'CLAUDE_CODE_IDLE_COMPACT_MIN_TOKENS' in block
  compaction = compactionOf(auto, idle, env, minTokens !== undefined && !inFile)
  return JSON.stringify(compaction) !== before
}

// The pane title carries the plugin version, read once at session start from the plugin manifest.
let version = ''
const readVersion = async ($: EngineInterface) => {
  const manifest = JSON.parse(await $.fs.read(`${$.plugin.root}/.claude-plugin/plugin.json`)) as { version?: unknown }
  version = typeof manifest.version === 'string' ? manifest.version : ''
}

const open = async ($: EngineInterface, placement?: 'widget') => {
  isOpened = true
  await $.ui.open({ id: PANE, title: version ? `empstack v${version}` : 'empstack', ...(placement && { placement }) })
}

const outOf = (agent: AgentInfo) => (agent.usage ?? []).reduce((n, u) => n + u.output_tokens, 0)

function replayed($: EngineInterface, rows: Awaited<ReturnType<EngineInterface['session']['messages']>>, agents: AgentInfo[]) {
  try {
    const listed = new Map<string, Listed>(agents.map(agent => [agent.id, { status: LISTED[agent.status], model: agent.model, effort: agent.effort?.toString(), tokens: agent.tokenCount, out: outOf(agent) }]))
    replay(seen, catalog, rows, { root: $.plugin.root, plugin: $.plugin.name, listed })
    childFiles.clear()
    turning($)
  } catch (error) {
    report($, 'replay', error)
  }
}

// While a subagent or a `claude -p` run runs its mark turns every half second; while a subagent runs the engine's agent
// list is read every 2 s. A subagent's first request's input, in its own transcript, is what it started with.
const SPIN = ['◜', '◝', '◞', '◟']
const START_READ = 1024 * 1024
const START_TRIES = 8
let frame = 0
let ticker: ReturnType<EngineInterface['clock']['every']> | undefined
const startTries = new Map<string, number>()
const listedOnce = new Set<string>()
const isAgentRunning = () => [...seen.agents.values()].some(agent => agent.status === 'running')
const isRunning = () => isAgentRunning() || [...seen.runs.values()].some(run => run.status === 'running')

async function firstRequestOf($: EngineInterface, id: string) {
  const { transcriptPath } = await $.session.info()
  const path = `${transcriptPath.replace(/\.jsonl$/, '')}/subagents/agent-${id}.jsonl`
  const { size } = await $.fs.stat(path)
  const head = await $.fs.read(path, { offset: 0, length: Math.min(size, START_READ) })
  const usage = /"input_tokens":(\d+),"cache_creation_input_tokens":(\d+),"cache_read_input_tokens":(\d+)/.exec(head)
  return usage ? Number(usage[1]) + Number(usage[2]) + Number(usage[3]) : undefined
}

// An agent the list held once and no longer holds has ended, though no report came.
async function readAgents($: EngineInterface) {
  const list = await $.agent.list()
  const ids = new Set(list.map(agent => agent.id))
  for (const agent of seen.agents.values()) if (agent.status === 'running' && listedOnce.has(agent.id) && !ids.has(agent.id)) reported(seen, agent.id, 'completed')
  for (const agent of list) {
    const mine = seen.agents.get(agent.id)
    if (!mine) continue
    listedOnce.add(agent.id)
    const tokens = agent.tokenCount ?? 0
    listedUsage(seen, agent.id, { tokens, out: outOf(agent) })
    if (agent.effort !== undefined) listedEffort(seen, agent.id, String(agent.effort))
    const status = LISTED[agent.status]
    if (mine.status === 'running' && (status === 'completed' || status === 'failed' || status === 'stopped')) reported(seen, agent.id, status)
    const tries = startTries.get(agent.id) ?? 0
    if (mine.start !== undefined || tokens === 0 || tries >= START_TRIES) continue
    startTries.set(agent.id, tries + 1)
    const start = await firstRequestOf($, agent.id).catch(() => undefined)
    if (start !== undefined) measuredStart(seen, agent.id, start)
  }
}

// A run's tokens, from its transcript in the projects folder of the session's folder: every 2 s while it runs, and once when it ends, then also in
// every projects folder, for a command that changed folder first.
const readEnded = new Set<string>()
const runHeads = new Map<string, { prompt: string; at: number }>()
async function readRuns($: EngineInterface) {
  const runs = [...seen.runs.values()].filter(run => (run.session !== undefined || run.prompt !== undefined) && !readEnded.has(run.id))
  if (runs.length === 0) return
  const [{ transcriptPath }, cwd] = await Promise.all([$.session.info(), $.session.cwd()])
  const projects = transcriptPath.split(/[\\/]/).slice(0, -2).join('/')
  for (const run of runs) {
    const ended = run.status !== 'running'
    if (ended) readEnded.add(run.id)
    // The command is left as sent, since a rewrite makes auto mode give no verdict on it: a run that names no session is found by its prompt.
    if (run.session === undefined) {
      const taken = new Set([...seen.runs.values()].flatMap(other => other.session ?? []))
      run.session = await findRunTranscript(io($), projects, cwd, run, { taken, heads: runHeads, scan: ended }).catch(() => undefined)
    }
    const path = run.transcript ?? (run.session === undefined ? undefined : await runTranscript(io($), projects, cwd, run.session, ended))
    const tokens = path === undefined ? undefined : await transcriptTokens(io($), path)
    if (tokens !== undefined) run.tokens = tokens
  }
}

function turning($: EngineInterface) {
  if (ticker || !isRunning()) return
  try {
    ticker = $.clock.every(500, () => {
      frame += 1
      void (frame % 4 === 0 ? Promise.all([isAgentRunning() ? readAgents($) : undefined, readRuns($)]) : Promise.resolve())
        .catch(() => undefined)
        .then(() => {
          if (!isRunning()) {
            ticker?.cancel()
            ticker = undefined
          }
          $.ui.invalidate('ui.render')
        })
    })
  } catch {}
}

// Sessions this session's shells start, from the records they write: see lib/child-runs.mjs. `inherited` is the folder this session's
// own parent named, read once before this session names its own. Records older than `linkedAt` are of an earlier run of a resumed session.
const CHILD_SLACK = 5000
let inherited: Promise<string | undefined> | undefined
let linked: string | undefined
let linkedAt = 0
let own: { path: string; record: ChildRecord & { prompt: string } } | undefined
let isRecordDue = true
const childFiles = new Map<string, number>()
let shellsRunning = 0
const shellTasks = new Set<string>()
let watcher: ReturnType<EngineInterface['clock']['every']> | undefined
const nowOf = ($: EngineInterface) => $.clock.now().catch(() => Date.now())

async function link($: EngineInterface) {
  const session = await $.session.id()
  inherited ??= $.env.get('EMPSTACK_CHILD_RECORDS').then(dir => parentDir(dir, session), () => undefined)
  await inherited
  if (linked === session) return
  const set = await $.env.set('EMPSTACK_CHILD_RECORDS', recordsDir(await stateRoot($), session))
  if ('deny' in set) return
  linked = session
  linkedAt = await nowOf($)
  childFiles.clear()
}

async function recordChild($: EngineInterface, prompt: string) {
  if (!isRecordDue) return
  isRecordDue = false
  const dir = await inherited
  if (dir === undefined) return
  const [session, { transcriptPath }, cwd, model, start] = await Promise.all([$.session.id(), $.session.info(), $.session.cwd(), $.session.model().catch(() => undefined), nowOf($)])
  own = { path: recordFile(dir, session), record: { session, transcript: transcriptPath, cwd, model, prompt, start } }
  await $.fs.write(own.path, recordText(own.record))
}

async function readChildren($: EngineInterface) {
  if (linked === undefined) return false
  const dir = recordsDir(await stateRoot($), linked)
  let isChanged = false
  for (const { name, mtimeMs } of await $.fs.list(dir).catch(() => [])) {
    if (!name.endsWith('.json') || childFiles.get(name) === mtimeMs) continue
    // One half written is read again next time.
    const record = parseRecord(await $.fs.read(under(dir, name)).catch(() => ''))
    if (record === undefined) continue
    childFiles.set(name, mtimeMs)
    if (record.start >= linkedAt - CHILD_SLACK) isChanged = childRan(seen, record) || isChanged
  }
  return isChanged
}

// While a shell call or a shell task runs, the folder is read every 2 s; once none does, a child with no end has stopped.
const isShellRunning = () => shellsRunning > 0 || shellTasks.size > 0
async function children($: EngineInterface) {
  const isRead = await readChildren($).catch(() => false)
  const isStopped = !isShellRunning() && childrenStopped(seen, await nowOf($))
  if (isRead || isStopped) {
    await readRuns($).catch(() => undefined)
    $.ui.invalidate('ui.render')
    turning($)
  }
  if (!isShellRunning()) {
    watcher?.cancel()
    watcher = undefined
  }
}

function watching($: EngineInterface) {
  if (watcher || !isShellRunning()) return
  try {
    watcher = $.clock.every(2000, () => void children($).catch(() => undefined))
  } catch {}
}

// A /clear or a resume in the running process ends the conversation with no session.start; the next prompt replays the one that took its place.
let isReplayDue = false

// Claude Code refuses a plugin's tool in a session with no built-in tools (--tools "").
const listContextTool = async ($: EngineInterface) =>
  (await $.tool.list()).some(tool => !tool.mcp) &&
  $.tool.register({
    name: 'adaptive-autocompact',
    description: CONTEXT_TOOL_DESCRIPTION,
    inputSchema: { type: 'object', properties: { compact: { type: 'string' }, next: { type: 'string' }, autocompact: { type: 'string' }, once: { type: 'boolean' }, raise: { type: 'string' } } },
    isDeferred: false,
  })

// The skills and playbooks, and the conversation replayed over them. Session start
// does not wait for their 40-odd reads; the hooks that show an entry wait instead.
let ready: Promise<void> = Promise.resolve()

// Each step stands alone: a failure is logged with EMPSTACK_DEBUG=1 and costs only itself.
const start = async ($: EngineInterface, isInteractive: boolean) => {
  const logged =
    <T,>(where: string, fallback: T) =>
    (error: unknown) => {
      report($, `session start: ${where}`, error)
      return fallback
    }
  const catalogLoaded = loadCatalog($).catch(logged('skills and playbooks', undefined))
  const [, , , , panes, rows, agents] = await Promise.all([
    readVersion($).catch(logged('plugin version', undefined)),
    readCacheTtl($).catch(logged('prompt cache time', false)),
    loadConfigs($)
      .catch(logged('switchboard and language', undefined))
      .then(() =>
        Promise.all([
          isAdaptive ? listContextTool($).catch(logged('context tool', undefined)) : undefined,
          recordsOf($).catch(error => report($, 'skill records', error)),
        ]),
      ),
    findAgents($).catch(logged('agent files', undefined)),
    $.ui.panes().catch(logged('panes', [])),
    $.session.messages().catch(logged('messages', [])),
    $.agent.list().catch(logged('agents', [])),
    readKeptDays($).catch(logged('days kept', false)),
    readCompaction($).catch(logged('compaction settings', false)),
    begin($, isInteractive).catch(logged('compaction', undefined)),
    $.command.register({ name: COMMAND, description: 'Open the empstack sidebar: the workflow this session is in, and every skill and playbook' }).catch(logged(COMMAND, undefined)),
    $.command.register({ name: LEGACY_COMMAND, description: `Old name of /${COMMAND}` }).catch(logged(LEGACY_COMMAND, undefined)),
    $.command.register({ name: AUTOCOMPACT, description: 'Show or set where this session alone auto-compacts', argumentHint: '[400k [once] | default]', immediate: true }).catch(logged(AUTOCOMPACT, undefined)),
    $.command.register({ name: LEGACY_AUTOCOMPACT, description: `Old name of /${AUTOCOMPACT}`, argumentHint: '[400k | default]', immediate: true }).catch(logged(LEGACY_AUTOCOMPACT, undefined)),
  ])
  boardText = await syncAutocompact($, boardText).catch(logged('autocompact sync', boardText))
  seeBoard(parseSwitches(boardText ?? ''))
  if (board.cliUpdate === 'on') void updateCli($).catch(logged('cli update', undefined))
  ready = catalogLoaded.then(() => {
    replayed($, rows, agents)
    // A pane drawn while the state above was still loading holds the empty view until it is told to draw again.
    $.ui.invalidate('ui.render')
  })
  // A reload leaves the sidebar drawn by the old module; open it again so its buttons are live.
  if (panes.some(pane => pane.id === PANE)) await open($)
  else if (board.sidebar === 'start') await open($, 'widget').catch(logged('sidebar', undefined))
  $.ui.invalidate('ui.render')
}

// A subagent auto-compacts at its agent type's autoCompactWindow, which only lowers the size settings give it. So each size a seat names gets a copy of worker at that size,
// and each `<agent type> autocompact` line a copy of that type from its file; spawns run on the copy. Claude Code's own types have no file and keep the settings' size.
const copyName = (type: string, size: number) => `${type}-${sizeName(size)}`
// The engine dispatches a type only from the turn after it registers, so a copy registered mid-turn waits in `pending` for the next prompt.
const copies = new Set<string>()
const pending = new Set<string>()
// Copies that failed to register, by name; not retried until their size is no longer called for or the session restarts.
const refusals = new Map<string, { type: string; reason: string }>()
// Agent types the person defined (<config dir>/agents, the project's .claude/agents winning), found once per session start.
// One with an unreadable kept field is not copied, so its spawns keep the type.
type AgentFile = { name: string; path: string; unreadable: string[] }
let agentFiles = new Map<string, AgentFile>()
// The person's own agent named worker: a size line names empstack's worker, so theirs is never copied.
let isWorkerNamed = false

async function findAgents($: EngineInterface) {
  const [dir, cwd] = await Promise.all([configDir($), $.session.cwd()])
  const found = new Map<string, AgentFile>()
  let isNamed = false
  for (const folder of [dir && `${dir}/agents`, `${cwd}/.claude/agents`]) {
    if (!folder) continue
    const files = (await $.fs.list(folder).catch(() => [])).filter(file => file.kind === 'file' && file.name.endsWith('.md'))
    for (const file of files) {
      const path = `${folder}/${file.name}`
      const text = await readOr($, path)
      if (text === undefined) continue
      const { fields, unreadable } = agentFile(text)
      const name = typeof fields.name === 'string' && fields.name ? fields.name : file.name.slice(0, -'.md'.length)
      if (name.toLowerCase() === WORKER) isNamed = true
      else if (isAgentTypeName(name)) found.set(name.toLowerCase(), { name, path, unreadable })
    }
  }
  agentFiles = found
  isWorkerNamed = isNamed
}

const agentTypes = () => [WORKER, ...[...agentFiles.values()].map(agent => agent.name)]
const uncopied = () =>
  new Map<string, Uncopied>([
    ...(isWorkerNamed ? [[WORKER, { sameName: true }] as const] : []),
    ...[...refusals.values()].map(({ type, reason }) => [type, { refused: reason }] as const),
    ...[...agentFiles.values()].flatMap(agent => (agent.unreadable.length > 0 ? [[agent.name, { unreadable: agent.unreadable }] as const] : [])),
  ])

// The `claude -p` switch pins shell calls, which no copy serves.
const wanted = ($: EngineInterface, read: Switchboard) => [
  ...[...read.models].flatMap(([name, seats]) => (name === CLAUDE_CALLS ? [] : [seats].flat())).flatMap(seat => (seat.autocompact ? [[WORKER, seat.autocompact] as const] : [])),
  ...read.agentAutocompact,
].flatMap(([type, size]) => {
  const file = type === WORKER ? { name: WORKER, path: `${$.plugin.root}/agents/${WORKER}.md`, unreadable: [] } : agentFiles.get(type)
  return file && file.unreadable.length === 0 ? [{ name: file.name, path: file.path, size, copy: copyName(file.name, size) }] : []
})

// `isMidTurn` holds a copy back from spawns until the next prompt. A failed registration keeps spawns on their type, and its row says why.
async function registerCopies($: EngineInterface, isMidTurn = false) {
  const wants = new Map(wanted($, board).map(want => [want.copy, want]))
  for (const copy of refusals.keys()) if (!wants.has(copy)) refusals.delete(copy)
  const missing = [...wants.values()].filter(want => !copies.has(want.copy) && !pending.has(want.copy) && !refusals.has(want.copy))
  await Promise.all(
    missing.map(({ name, path, size, copy }) =>
      (async () => {
        const { fields, prompt, unreadable } = agentFile(await $.fs.read(path))
        const found = agentFiles.get(name.toLowerCase())
        const type = name === WORKER ? `${$.plugin.name}:${WORKER}` : name
        if (unreadable.length > 0) {
          if (found) found.unreadable = unreadable
          return
        }
        await $.agent.register({
          ...Object.fromEntries(Object.entries(fields).filter(([key]) => COPIED.includes(key))),
          name: copy,
          description: `${type} that auto-compacts at ${sizeName(size)}. empstack picks it: spawn ${type}.`,
          prompt,
          autoCompactWindow: size,
        })
        ;(isMidTurn ? pending : copies).add(copy)
      })().catch((error: unknown) => {
        refusals.set(copy, { type: name, reason: error instanceof Error ? error.message : String(error) })
        $.ui.invalidate('ui.render')
      }),
    ),
  )
}

function newTurnCopies() {
  for (const copy of pending) copies.add(copy)
  pending.clear()
}

// A workflow's agents start with no Agent call for the Agent gate to pin, so their spawn takes the pin's model here.
// Measured on Claude Code 2.1.346: a model set on the spawn holds, an effort does not.
function pinned(e: AgentSpawnInput): AgentSpawnInput {
  if (e.workflow === undefined) return e
  const { model } = valueFor(board.models, e.prompt)
  if (model === 'auto') return e
  if (model !== 'inherit') return { ...e, model }
  const { model: _, ...rest } = e
  return rest
}

function onCopy(e: AgentSpawnInput, plugin: string): AgentSpawnInput {
  const type = e.subagentType === `${plugin}:${WORKER}` ? WORKER : e.subagentType.includes(':') ? undefined : agentFiles.get(e.subagentType.toLowerCase())?.name
  const size = type && agentSize(board, type, e.prompt)
  const copy = type && size !== undefined ? copyName(type, size) : undefined
  return copy !== undefined && copies.has(copy) ? { ...e, subagentType: `${plugin}:${copy}` } : e
}

// Transcripts known to have invoked empstack; one never stops being one.
const empstackSessions = new Set<string>()

// In an empstack session a worker's brief opens with the worker rules (lib/contract.mjs).
async function withRules($: EngineInterface, e: AgentSpawnInput): Promise<AgentSpawnInput> {
  if (!isWorker(e.subagentType)) return e
  const { transcriptPath } = await $.session.info()
  if (!empstackSessions.has(transcriptPath)) {
    if (!(await isEmpstackSession(transcriptPath, io($)))) return e
    empstackSessions.add(transcriptPath)
  }
  const folder = under($.plugin.root, 'skills', 'empstack')
  const [worker, contract] = await Promise.all([$.fs.read(under(folder, 'worker.md')), $.fs.read(under(folder, 'references', 'worker-contract.md'))])
  const prompt = workerBrief(e.subagentType, e.prompt, { folder, worker, contract })
  return prompt === undefined ? e : { ...e, prompt }
}

const isMain = (e: object) => (e as { agentId?: string }).agentId === undefined

// A background task's notification ends the run that started it.
async function heard($: EngineInterface, text: string) {
  if (!text.includes('<task-notification>')) return
  for (const [, task] of text.matchAll(/<task-id>([^<]*)<\/task-id>/g)) shellTasks.delete(task.trim())
  await children($)
  if (!notified(seen, text, await $.clock.now().catch(() => Date.now()))) return
  await readRuns($).catch(() => undefined)
  $.ui.invalidate('ui.render')
}

const textOfRow = (content: unknown) =>
  typeof content === 'string' ? content : Array.isArray(content) ? content.map(block => (typeof block?.text === 'string' ? block.text : '')).join('\n') : ''

const claudeCalls = (tool: string, command: unknown) => {
  try {
    return modelCalls(tool, command)
  } catch {
    return []
  }
}

const promptOf = (tool: string, command: unknown) => {
  try {
    return runPrompt(tool, command)
  } catch {}
}
const sessionOf = (tool: string, command: unknown) => {
  try {
    return runSession(tool, command)
  } catch {}
}

// At session start, each desktop config the `mcp idle` switch rewrote, and the note for the first prompt asking for a desktop app restart.
let desktopChanged: { path: string; wrapped: string[]; unwrapped: string[] }[] = []
let desktopNote = ''
// A sync this session changed a desktop config: the app needs a restart, even
// after a later sync that changed nothing.
let isRestartDue = false

const isFileAt = ($: EngineInterface, path: string) => $.fs.stat(path).then(stat => stat.kind === 'file', () => false)

// A node by absolute path, since a GUI app often lacks the shell's PATH: the first
// on PATH that is not temporary, else the file a temporary one (fnm's per-shell
// link) points to, else that temporary one.
async function findNode($: EngineInterface, isWindows: boolean, tempDirs: string[]) {
  const [path, fnmDir] = await Promise.all([$.env.get('PATH').then(async value => value || (await $.env.get('Path'))), $.env.get('FNM_DIR')])
  const found: string[] = []
  for (const node of nodeCandidates({ path: path ?? '', isWindows, fnmDir })) if (await isFileAt($, node)) found.push(node)
  const node = pickNode(found, tempDirs)
  if (node === undefined || !isTemporaryNode(node, tempDirs)) return node
  const real = await $.process
    .run([node, '-p', 'require("fs").realpathSync(process.execPath)'], { timeoutMs: 4000 })
    .then(({ stdout }) => stdout.trim(), () => '')
  return real && !isTemporaryNode(real, tempDirs) && (await isFileAt($, real)) ? real : node
}

// Writes only a config whose text changes, after a one-time backup, and installs proxy.mjs outside the versioned plugin folder. An unparseable config is left alone.
async function syncDesktop($: EngineInterface, read: Switchboard) {
  desktopChanged = []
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
  for (const path of paths) {
    try {
      const text = await readOr($, path)
      if (text === undefined) continue
      const liveNodes: string[] = []
      if (!setting.off) for (const wrappedNode of wrappedNodes(text)) if (await isFileAt($, wrappedNode)) liveNodes.push(wrappedNode)
      const plan = planMcpIdle(text, setting, { proxyPath, node, keep: read.mcpIdleKeep, liveNodes, tempDirs })
      if (!plan) {
        if (parseConfig(text) === undefined) report($, 'mcp idle', new Error(`${path} does not parse as JSON; left alone`))
        continue
      }
      if (!(await $.fs.exists(`${path}${BACKUP_SUFFIX}`).catch(() => true))) await $.fs.write(`${path}${BACKUP_SUFFIX}`, text)
      await $.fs.write(path, plan.text)
      desktopChanged.push({ path, wrapped: plan.wrapped, unwrapped: plan.unwrapped })
    } catch (error) {
      report($, 'mcp idle', error)
    }
  }
  desktopNote = restartNote(desktopChanged, setting)
  if (desktopChanged.length > 0) isRestartDue = true
}

let refused: { line: string; reason: string } | undefined
let editing: string | undefined
// A Switches row's hover explanation, by what editing it changes.
const SWITCH_TIPS: Record<Exclude<SwitchEdit['kind'], 'option' | 'seat' | 'cache' | 'compaction' | 'idleMin' | 'foldSessions'>, string> = { session: 'switch/this session', autocompact: 'switch/model autocompact', subagent: 'switch/agent autocompact', retention: 'switch/transcripts' }
const SEAT_TIPS: Record<string, string> = { default: 'switch/no switch', [CLAUDE_CALLS]: 'switch/claude calls' }
const switchTip = ({ edit, name }: SwitchRow) =>
  edit?.kind === 'compaction'
    ? `switch/${edit.line}`
    : edit === undefined || edit.kind === 'option' ? `switch/${edit?.line ?? name}` : edit.kind === 'cache' ? 'switch/prompt cache' : edit.kind === 'seat' ? (SEAT_TIPS[edit.line] ?? 'switch/model switch') : SWITCH_TIPS[edit.kind]
const fieldKey = (edit: SwitchEdit) => `edit:${edit.kind === 'session' ? 'this session' : edit.line}`

async function editBoard($: EngineInterface, change: (text: string) => string) {
  if (boardPath === undefined) await configs($)
  if (boardPath === undefined) throw new Error('no config folder')
  const read = await textOf($, boardPath)
  if (read === null) throw new Error('switches.md cannot be read')
  const text = read ?? ''
  const next = change(text)
  if (next !== text) await $.fs.write(boardPath, next)
  boardText = await syncAutocompact($, next).catch(() => next)
  seeBoard(parseSwitches(boardText))
  await registerCopies($, true).catch(() => undefined)
}

// The settings sources above settings.json, by where a person finds them.
const ABOVE = [
  ['project', '.claude/settings.json'],
  ['local', '.claude/settings.local.json'],
  ['flag', '--settings'],
  ['policy', 'managed settings'],
] as const
const at = (settings: unknown, path: string) =>
  path.split('.').reduce<unknown>((value, key) => (typeof value === 'object' && value !== null ? (value as Record<string, unknown>)[key] : undefined), settings)

// settings.json is Claude Code's own file, so only the keys `change` sets change, in the file's own style.
// Not written, and why, when a source above holds another value at one of `paths` (`env.NAME` reaches into env): it would not take.
async function editSettings($: EngineInterface, paths: string[], change: (settings: Record<string, unknown>) => void): Promise<string | undefined> {
  if (settingsPath === undefined) await configs($)
  if (settingsPath === undefined) throw new Error('no config folder')
  const [text, above] = await Promise.all([textOf($, settingsPath), Promise.all(ABOVE.map(([source]) => $.settings.read({ source }).catch(() => ({}))))])
  if (text === null) throw new Error('settings.json cannot be read')
  const settings = text === undefined ? {} : (JSON.parse(text.replace(/^\uFEFF/, '')) as Record<string, unknown>)
  change(settings)
  const held = above.findIndex(source => paths.some(path => at(source, path) !== undefined && JSON.stringify(at(source, path)) !== JSON.stringify(at(settings, path))))
  if (held >= 0) return `${ABOVE[held]?.[1]} sets it, and outranks settings.json`
  await $.fs.write(settingsPath, format(settings, text ?? '{}\n'))
  return undefined
}

async function setCacheTtl($: EngineInterface, key: 'promptCacheTtl' | 'subagentPromptCacheTtl', value: string) {
  const envName = key === 'promptCacheTtl' ? 'CLAUDE_CODE_PROMPT_CACHE_TTL' : 'CLAUDE_CODE_SUBAGENT_PROMPT_CACHE_TTL'
  const held = await editSettings($, [key, `env.${envName}`], settings => {
    settings[key] = value
    // The env var outranks the setting, so one kept in settings.json's env block moves with it.
    const envBlock = settings.env
    if (typeof envBlock === 'object' && envBlock !== null && envName in envBlock) {
      const kept = { ...(envBlock as Record<string, unknown>) }
      kept[envName] = value
      settings.env = kept
    }
  })
  if (held) return held
  cacheTtl = key === 'promptCacheTtl' ? { ...cacheTtl, main: value } : { ...cacheTtl, sub: value }
  return undefined
}

async function applyEdit($: EngineInterface, edit: SwitchEdit, value: string): Promise<string | undefined> {
  const typed = value.trim()
  if (edit.kind === 'cache') {
    if (typed !== '5m' && typed !== '1h') return labels.badCache
    return setCacheTtl($, edit.line, typed)
  }
  if (edit.kind === 'compaction') {
    const isOn = typed === 'on'
    // Written even when on: Claude Code also reads an older autoCompactEnabled from ~/.claude.json.
    const held = await editSettings($, [edit.line], settings => {
      settings[edit.line] = isOn
    })
    if (held) return held
    compaction = edit.line === 'autoCompactEnabled' ? { ...compaction, isAutoOn: isOn } : { ...compaction, isIdleOn: isOn }
    return undefined
  }
  if (edit.kind === 'retention') {
    // Claude Code takes any whole number from 1; past 2^53 - 1 a number is not held exactly.
    const days = Number(typed)
    if (!/^\d+$/.test(typed) || !Number.isSafeInteger(days) || days < 1) return labels.badDays
    const held = await editSettings($, ['cleanupPeriodDays'], settings => {
      settings.cleanupPeriodDays = days
    })
    if (held) return held
    keptDays = days
    return undefined
  }
  const raw = edit.kind !== 'seat' && [labels.defaultSize, ...Object.values(LABELS).map(words => words.defaultSize)].includes(typed) ? 'default' : typed
  if (edit.kind === 'foldSessions') {
    const count = /^\d+$/.test(typed) ? Number(typed) : 0
    if (count < 1 || count > 200) return labels.badCount
    await editBoard($, text => withLine(text, edit.line, String(count)))
    return undefined
  }
  if (edit.kind === 'idleMin') {
    const size = windowOf(raw)
    if (size === undefined) return labels.badSize
    const held = await editSettings($, [`env.${edit.line}`], settings => {
      const block = typeof settings.env === 'object' && settings.env !== null ? { ...(settings.env as Record<string, unknown>) } : {}
      // Claude Code reads only digits there: 300k goes in as 300000.
      if (size === 'default') delete block[edit.line]
      else block[edit.line] = String(size)
      if (Object.keys(block).length > 0) settings.env = block
      else delete settings.env
    })
    if (held) return held
    compaction = { ...compaction, minTokens: size === 'default' ? IDLE_MIN_TOKENS : size }
    return undefined
  }
  if (edit.kind === 'session') {
    if (windowOf(raw) === undefined) return labels.badSize
    return setSessionAutocompact($, raw)
  }
  if (edit.kind === 'autocompact') {
    const size = autocompactValue(raw)
    if (size === undefined) return labels.badAutocompact
    await editBoard($, text => withAutocompactLine(text, edit.line.split(' ')[0] as Model, size))
    return undefined
  }
  if (edit.kind === 'subagent') {
    const size = autocompactValue(raw || 'default')
    if (size === undefined) return labels.badAutocompact
    await editBoard($, text => (size === 'auto' ? withoutLine(text, edit.line) : withLine(text, edit.line, sizeName(size))))
    return undefined
  }
  if (edit.kind === 'seat') {
    if (raw === '' || !raw.split(',').every(isSeat)) return labels.badSeat
    await editBoard($, text => withLine(text, edit.line, raw.toLowerCase()))
    return undefined
  }
  const isIdle = edit.line === 'mcp idle'
  await editBoard($, text => (isIdle && value === labels.untouched ? withoutLine(text, edit.line) : withLine(text, edit.line, value)))
  if (isIdle) {
    await syncDesktop($, board)
    desktopNote = ''
  }
  return undefined
}

// One edit at a time, so each reads what the one before wrote.
let edits = Promise.resolve()
const edited = ($: EngineInterface, edit: SwitchEdit, value: string) =>
  (edits = edits
    .then(() => applyEdit($, edit, value))
    .catch((error: unknown) => {
      report($, `sidebar edit ${edit.line}`, error)
      return error instanceof Error ? error.message : String(error)
    })
    .then(reason => {
      refused = reason === undefined ? undefined : { line: edit.line, reason }
      if (reason === undefined && editing === fieldKey(edit)) editing = undefined
      $.ui.invalidate('ui.render')
    }))

function redrawn<T>($: EngineInterface, result: T): T {
  $.ui.invalidate('ui.render')
  return result
}

async function withSize<T extends { deny?: unknown; context?: readonly string[] }>($: EngineInterface, result: T): Promise<T> {
  if (result.deny !== undefined) return result
  const line = await stepSize($)
  return line ? { ...result, context: [...(result.context ?? []), line] } : result
}

const doneSteps = () => planItems(seen.plan).filter(step => step.status === 'completed').length

const show = ($: EngineInterface, key: () => string | undefined, fromMain: boolean) => {
  try {
    const shown = key()
    if (shown === undefined || !catalog.has(shown)) return
    if (!isOpened && isSidebarOn) void open($, 'widget').catch(() => undefined)
    if (note(seen, shown, fromMain)) $.ui.invalidate('ui.render')
  } catch {}
}

// The repository's skill records, found and the session recorded once per session id: `/clear` and a resume
// bring a new id without a session start. A headless run is no session of the person's: it reads them and records nothing.
let skillRecords: { sid: string; found: Promise<{ dir: string; sid: string; isRecorded: boolean }> } | undefined
async function recordsOf($: EngineInterface) {
  const sid = await $.session.id()
  const known = skillRecords
  if (known && known.sid === sid) return known.found
  const found = (async () => {
    const at = io($)
    const [cwd, env] = await Promise.all([$.session.cwd(), at.te.env()])
    const records = { dir: await skillsDir(cwd, at), sid, isRecorded: !isHeadless({ mode: 'auto' }, env) }
    if (records.isRecorded) await recordSession(records.dir, sid, at, Date.now(), started.skillFoldSessions).catch(error => report($, 'skill records', error))
    return records
  })()
  skillRecords = { sid, found }
  found.catch(() => skillRecords?.found === found && (skillRecords = undefined))
  return found
}

async function recordSkill($: EngineInterface, skill: string) {
  const { dir, sid, isRecorded } = await recordsOf($)
  if (isRecorded) await recordCall(dir, sid, io($), skill)
}

async function foldSkills($: EngineInterface, text: string) {
  if (started.skillFold === 'off') return text
  const [{ dir, sid }, usage] = await Promise.all([recordsOf($), $.session.usage({ breakdown: 'summary' })])
  const skills = usage.context.breakdown?.skills?.skillFrontmatter
  if (!skills) return text
  return foldedListing(text, dir, sid, io($), { skills: new Set(skills.map(s => s.name)), own: $.plugin.name, sessions: started.skillFoldSessions })
}

export const register: Register = (on, options) => {
  tools(on, options)

  on('prompt.attachment', async ($, e, next) => {
    const sent = await next(e)
    const text = sent.text
    if (typeof text !== 'string') return sent
    const change =
      e.type === 'skill_listing'
        ? { where: 'skill listing', work: () => foldSkills($, text) }
        : e.type === 'mcp_instructions_delta'
          ? { where: 'MCP instructions', work: async () => holdBack(text, { session_id: await $.session.id() }, io($)) }
          : undefined
    if (!change) return sent
    const changed = await change.work().catch(error => {
      report($, change.where, error)
      return text
    })
    return changed === text ? sent : { ...sent, text: changed }
  })

  on('session.start', async ($, e, next) => {
    await Promise.all([
      link($).catch(error => report($, 'started runs', error)),
      start($, e.isInteractive).catch(error => report($, 'session start', error)),
    ])
    refusals.clear()
    newTurnCopies()
    await registerCopies($).catch(() => undefined)
    await syncDesktop($, board).catch(error => report($, 'mcp idle', error))
    return next(e)
  })

  on('tool.run', { tool: 'mcp__empstack__adaptive-autocompact' }, async ($, e) =>
    isAdaptive && isMain(e)
      ? redrawn($, await request($, e as Request))
      : { deny: 'Only the main conversation compacts or moves where it auto-compacts.' },
  )

  for (const command of [COMMAND, LEGACY_COMMAND])
    on('command.run', { command }, async $ => {
      await open($).catch(() => undefined)
      return { text: labels.opened }
    })
  on('command.describe', { command: LEGACY_COMMAND }, ($, e, next) => next({ ...e, isHidden: true }))

  for (const command of [AUTOCOMPACT, LEGACY_AUTOCOMPACT])
    on('command.run', { command }, async ($, e) => redrawn($, { text: await autocompact($, e.args) }))
  on('command.describe', { command: LEGACY_AUTOCOMPACT }, ($, e, next) => next({ ...e, isHidden: true }))

  on('skill.prompt', async ($, e, next) => {
    await ready
    const key = skillKey(e.skill, $.plugin.name)
    show($, () => key, isMain(e))
    if (key === `skill/${AUTOCOMPACT.slice('empstack-'.length)}`) {
      const asked = /^Asked for: (.*)$/m.exec(e.text)?.[1] ?? ''
      return redrawn($, { text: `${await autocompact($, asked)}\nTell the person in one line what is set now.` })
    }
    return next(e)
  })

  // skill.prompt does not say whose call it serves, so a subagent's is stopped here.
  on('tool.call', { tool: 'Skill' }, async ($, e, next) => {
    if (!isMain(e) && skillKey(e.skill, $.plugin.name) === `skill/${AUTOCOMPACT.slice('empstack-'.length)}`)
      return { deny: 'Only the main conversation moves where it auto-compacts.' }
    await recordSkill($, e.skill).catch(error => report($, 'skill records', error))
    return next(e)
  })

  on('tool.call', { tool: ['Read'] }, async ($, e, next) => {
    const key = e.tool === 'Read' ? readKey(e.file_path, $.plugin.root) : undefined
    if (key !== undefined) await ready
    show($, () => key, isMain(e))
    const result = await next(e)
    return isAdaptive && isMain(e) && key?.startsWith('playbook/') ? withSize($, result) : result
  })

  // The session-start note sends the model to these files, so reading them asks for no yes. A deny stays a deny.
  on('tool.check', { tool: ['Read', 'Bash'] }, async ($, e, next) => {
    const verdict = await next(e)
    return verdict.decision === 'ask' && readsOwnSkills(e.tool, e.input, $.plugin.root) ? { decision: 'allow', reason: "a read of empstack's own skill files" } : verdict
  })
  on('tool.call', { tool: PLAN_TOOLS }, async ($, e, next) => {
    const result = await next(e)
    if (!isMain(e)) return result
    const done = isAdaptive ? doneSteps() : 0
    try {
      planned(seen, e.tool, e, result)
      $.ui.invalidate('ui.render')
    } catch {}
    return isAdaptive && doneSteps() > done ? withSize($, result) : result
  })

  pretool(
    on,
    e => {
      saw(e)
      if (e.agentId !== undefined) calledTool(seen, e.agentId, e.tool)
    },
    (e, out) => withNote(e, out, board.toolOutputFold !== 'off'),
  )
  // The engine takes one http.fetch hook without a matcher, so the auto mode rules, system prompt overlay and tool output fold share it.
  on('http.fetch', async ($, e, next) => {
    if (next.origin?.plugin !== 'engine' || !isMessages(e.url, e.init)) return next(e)
    return withoutPruned($, e, shorter => overlaid($, shorter, started.promptOverlay === 'on', request => folded($, request, board.toolOutputFold !== 'off', next)))
  })

  on('tool.call', { tool: [START_SESSION] }, ($, e, next) => raisedStart($, e, next, started.promptOverlay === 'on'))

  // A shell call that starts `claude` is a row from when it runs to its answer or, sent to the background, to its task's notification.
  // Any shell call or task may start a session that runs no `claude` its command names, as a script does: its record makes it a row.
  on('tool.run', { tool: ['Bash', 'PowerShell'] }, async ($, e, next) => {
    const id = e.tool_use_id
    const calls = id === undefined ? [] : claudeCalls(e.tool, e.command)
    const isClaude = id !== undefined && calls.length > 0
    const now = () => $.clock.now().catch(() => Date.now())
    // Bookkeeping that throws must not cost the call: before `next` the engine would skip this hook, after it the call would read as refused.
    const noted = (change: () => void) => {
      try {
        change()
        $.ui.invalidate('ui.render')
      } catch {}
    }
    if (isClaude) {
      const start = await now()
      noted(() => ranClaude(seen, { id, calls, description: e.description ?? '', start, session: sessionOf(e.tool, e.command), prompt: promptOf(e.tool, e.command) }))
      turning($)
    }
    shellsRunning += 1
    watching($)
    // Only the sidebar shows this, so the call does not wait for it.
    const ended = async (out: Parameters<typeof answered>[2]) => {
      shellsRunning -= 1
      const at = isClaude ? await now() : 0
      await children($).catch(() => undefined)
      if (!isClaude) return
      noted(() => answered(seen, id, out, at))
      await readRuns($).then(() => $.ui.invalidate('ui.render')).catch(() => undefined)
    }
    let out: Awaited<ReturnType<typeof next>>
    try {
      out = await next(e)
    } catch (error) {
      void ended({ isError: true })
      throw error
    }
    const task = (out.result as { backgroundTaskId?: unknown } | undefined)?.backgroundTaskId
    if (typeof task === 'string') shellTasks.add(task)
    void ended(out)
    return out
  })

  // The queue holds a task's notification from the moment the task ends, a subagent's too; a prompt carries it only once the call running then ends.
  on('session.append', { door: 'queue' }, async ($, e, next) => {
    await heard($, textOfRow(e.message.content)).catch(() => undefined)
    return next(e)
  })
  events(on)

  on('session.end', async ($, e, next) => {
    if (own) {
      const record = { ...own.record, end: await nowOf($) }
      await $.fs.write(own.path, recordText(record)).catch(error => report($, 'started runs', error))
      own = undefined
    }
    if (e.reason === 'clear' || e.reason === 'resume') {
      Object.assign(seen, unseen())
      shellTasks.clear()
      childFiles.clear()
      isReplayDue = true
      measured += 1
      firstReading = undefined
      parts = undefined
      announced.path = ''
      forgetRules()
      await restarted($).catch(() => undefined)
      $.ui.invalidate('ui.render')
    }
    return next(e)
  })

  on('prompt.submit', async ($, submitted, next) => {
    if (isMain(submitted))
      await link($)
        .then(() => recordChild($, submitted.text))
        .catch(error => report($, 'started runs', error))
    await children($).catch(() => undefined)
    const e = (isMain(submitted) && (await firstPrompt($, submitted, next.budget.ms).catch(() => undefined))) || submitted
    if (e.origin?.kind === 'task-notification') await heard($, e.text).catch(() => undefined)
    if (isReplayDue) {
      isReplayDue = false
      await ready
      const [rows, agents] = await Promise.all([$.session.messages().catch(() => []), $.agent.list().catch(() => [])])
      replayed($, rows, agents)
    }
    const carried = isMain(e) ? carry($, e) : []
    if (!Array.isArray(carried)) return carried
    const wasActive = newTurn(seen)
    const changed = await Promise.all([reread($).catch(() => false), readCacheTtl($).catch(() => false), readKeptDays($).catch(() => false), readCompaction($).catch(() => false)])
    if (changed.includes(true) || wasActive) $.ui.invalidate('ui.render')
    // A prompt delivered into the running turn (turnId) starts no turn, so its copies wait for one that does.
    const isMidTurn = e.turnId !== undefined
    if (!isMidTurn) newTurnCopies()
    await registerCopies($, isMidTurn).catch(() => undefined)
    const desktop = isMain(e) ? desktopNote : ''
    if (desktop) desktopNote = ''
    // Claude Code takes the context the prompt carries into next(), not what
    // comes back, so the size is read first.
    const notes = [desktop, ...carried, ...(isMain(e) ? lateNotes() : []), ...(isAdaptive ? await sizeOf($, e) : [])].filter(Boolean)
    return next(notes.length > 0 ? { ...e, context: [...(e.context ?? []), ...notes] } : e)
  })

  on('turn.complete', async ($, e, next) => {
    const result = await next(e)
    await children($).catch(() => undefined)
    if (isMain(e)) {
      await act($, e.reason === 'answer')
    }
    return result
  })

  on('session.measure', ($, e, next) => {
    if (!e.changed.includes('context')) return next(e)
    measured += 1
    return redrawn($, next(e))
  })

  // Every compaction of the main conversation that stands gets the handoff shape after its instructions; a PreCompact hook's output would show in the /compact row. A precompute installs nothing.
  on('session.compact', async ($, e, next) => {
    const adaptive = e.trigger === 'manual' && isMain(e) ? summaryOf() : undefined
    const instructions = withShape(e.instructions || adaptive)
    const result = await next(instructions === e.instructions ? e : { ...e, instructions })
    if (result.skip === undefined && e.trigger !== 'precompute' && isMain(e)) {
      measured += 1
      redrawn($, await compacted($))
    }
    return result
  })

  on('agent.spawn', async ($, e, next) => {
    const copied = onCopy(pinned(e), $.plugin.name)
    const spawn = await withRules($, copied).catch(() => copied)
    const result = await next(spawn)
    const id = result.agentId
    if (id === undefined) return result
    try {
      spawned(seen, { id, prompt: e.prompt, description: e.description, type: spawn.subagentType, model: result.model })
      $.ui.invalidate('ui.render')
      turning($)
      void readAgents($)
        .then(() => $.ui.invalidate('ui.render'))
        .catch(() => undefined)
    } catch {}
    return result
  }).catch(($, e, next) => next(e))

  on('agent.report', async ($, e, next) => {
    reported(seen, e.agentId, e.status)
    await readAgents($).catch(() => undefined)
    $.ui.invalidate('ui.render')
    return next(e)
  })

  // Here, not a command hook: SubagentStart has no other empstack hook, so each spawn waited on a node process start.
  on('classic.SubagentStart', async ($, e, next) => {
    const below = await next(e)
    const contract = workerContract(e.agent_type, $.plugin.root)
    return contract ? { ...below, additionalContext: [...(below.additionalContext ?? []), contract] } : below
  })

  // A prompt empstack submits is not the person's words, so its row draws empty; ctrl+o shows it dim.
  on('ui.render', { component: 'UserMessage' }, async ($, e, next) => {
    const { origin, text, isExpanded } = e.props
    if (origin.kind !== 'plugin' || origin.name !== $.plugin.name) return next(e)
    const { Box, Text } = $.ui.resolve(e)
    return isExpanded ? <Text dimColor>{text}</Text> : <Box />
  })

  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    const { Box, Text, Button, Input } = $.ui.resolve(e)
    const claudeMark = <Box width={1} height={1} backgroundColor={CLAUDE} />
    const isTerminal = e.surface === 'terminal'
    const sizeWidth = isTerminal ? SIZE_WIDTH.terminal : SIZE_WIDTH.other
    const drawn = new Set<string>()
    const tips: Record<string, string> = TIPS[labels === LABELS.Korean ? 'Korean' : 'English']
    let keys = 0
    const card = (text: string, indent: number, hover: { display: 'flex'; scope?: string }) => (
      <Box display="none" hover={hover} paddingLeft={indent}>
        <Text dimColor italic size="caption" wrap="wrap">
          {text}
        </Text>
      </Box>
    )
    // A keyed Box is a hover scope: the card under the items shows while the pointer is over them.
    const tipped = (key: string | undefined, indent: number, ...items: unknown[]) => {
      const text = key === undefined ? undefined : tips[key]
      if (text === undefined) return items as never
      return (
        <Box key={`tip${keys++}`} flexDirection="column">
          {items as never}
          {card(text, indent, { display: 'flex' })}
        </Box>
      )
    }
    // Side by side, an item heats a scope its card shares instead.
    const scoped = (key: string, indent: number) => {
      const scope = `tip${keys++}`
      return { on: { scope }, card: card(tips[key] ?? '', indent, { scope, display: 'flex' }) }
    }
    const pressed = (button: unknown) => <Box key={`press${keys++}`}>{button as never}</Box>
    const field = (edit: Extract<SwitchEdit, { text: string }>, isUnreadable: boolean) => {
      const key = fieldKey(edit)
      drawn.add(key)
      if (editing !== key)
        return (
          pressed(
            <Button
              key={key}
              plain
              hover={{ underline: true }}
              onPress={() => {
                editing = key
                $.ui.invalidate('ui.render')
              }}
            >
              <Text bold color={isUnreadable ? FAILED : VALUE}>
                {edit.text}
              </Text>
            </Button>,
          )
        )
      const width = edit.kind === 'seat' || edit.kind === 'retention' ? Math.max(sizeWidth, edit.text.length + sizeWidth - 4) : sizeWidth
      return (
        <Box key={`field:${key}`} flexShrink={0} width={width + (isTerminal ? 0 : SUBMIT_WIDTH)}>
          <Input key={key} value={edit.text} autoFocus submitLabel={labels.set} onSubmit={(value: string) => edited($, edit, value)} />
        </Box>
      )
    }
    const extra = ({ extra }: SwitchRow) =>
      extra === undefined
        ? []
        : [
            <Text key="extra-gap" dimColor> </Text>,
            extra.edit ? field(extra.edit, false) : <Text key="extra" bold color={extra.isWarning ? NOW : VALUE}>{extra.value}</Text>,
          ]
    const controls = (row: SwitchRow) => [...choices(row), ...extra(row)]
    const choices = (row: SwitchRow) => {
      const edit = row.edit
      if ((edit?.kind === 'option' || edit?.kind === 'cache' || edit?.kind === 'compaction') && row.options)
        return row.options.flatMap((option, j) => [
          // The desktop pads each Button, so its dot needs no spaces of its own.
          ...(j > 0 ? [<Text key={`sep-${option}`} dimColor>{isTerminal ? ' · ' : '·'}</Text>] : []),
          pressed(
            <Button key={`set:${edit.line}:${option}`} plain hover={{ underline: true }} onPress={() => edited($, edit, option)}>
              {option === row.value ? (
                <Text bold color={VALUE}>
                  {option}
                </Text>
              ) : (
                <Text dimColor>{option}</Text>
              )}
            </Button>,
          ),
        ])
      if (edit && edit.kind !== 'option' && edit.kind !== 'cache' && edit.kind !== 'compaction') return [field(edit, row.unreadable !== undefined)]
      return [<Text key="value" bold color={VALUE}>{row.value}</Text>]
    }
    const [session, now, , clockNow] = await Promise.all([sessionAutocompact($).catch(() => undefined), contextNow($).catch(() => undefined), ready, $.clock.now().catch(() => Date.now())])
    if (opened.has('parts') && parts?.at !== measured) {
      const at = measured
      const [usage, permissions] = await Promise.all([$.session.usage({ breakdown: 'summary' }), $.settings.read({ key: 'permissions' }).catch(() => undefined)]).catch(() => [undefined, undefined] as const)
      if (usage) parts = { at, breakdown: usage.context.breakdown, hidden: hiddenTools((permissions as { deny?: unknown } | undefined)?.deny) }
    }
    const listsBuiltins = (b: unknown) => typeof b === 'object' && b !== null && ('systemTools' in b || 'deferredBuiltinTools' in b)
    const isNamed = opened.has('parts') && detail && parts !== undefined && !listsBuiltins(parts.breakdown)
    if (isNamed && builtins?.at !== measured) {
      const last = builtins?.names ?? Promise.resolve(undefined)
      builtins = { at: measured, names: last.then(() => builtinNames($)).catch(() => undefined) }
    }
    const builtinList = isNamed ? await builtins?.names : undefined
    // The engine counts the system prompt and tools as it built them; the overlay's change goes back where it was made.
    const shrink = started.promptOverlay === 'on' ? overlayShrink() : undefined
    const sent = opened.has('parts') && parts ? overlaidBreakdown(parts.breakdown, shrink) : undefined
    const reading = sent ? readingOf(sent.breakdown, builtinList) : undefined
    // Only a reading taken since the last measure seeds the start values, so one from before a /clear never does; while
    // the overlay is on, only one taken once it has sent a system prompt.
    const isSent = started.promptOverlay !== 'on' || shrink !== undefined || overlayHealth() === 'refused'
    if (reading && firstReading === undefined && parts?.at === measured && isSent) firstReading = startOf(reading)
    const view = viewOf(catalog, seen, board, started, session, labels, isRestartDue, agentTypes(), uncopied(), cacheTtl, keptDays, compaction, overlayHealth())
    const nameOf = (entry: Entry) => (entry.key.startsWith('stage/') ? labels[entry.group] : entry.name)
    const names = (list: Entry[]) => (list.length === 0 ? labels.none : list.map(nameOf).join(' · '))
    const toggle = (fold: Fold) => () => {
      if (!unfolded.delete(fold)) unfolded.add(fold)
      $.ui.invalidate('ui.render')
    }
    // Only the mark carries a finished row's color; the row reads dim beside it.
    const row = (indent: string, { mark, color }: Marked, text: string, dim: boolean) => (
      <Text wrap="wrap">
        {indent}
        <Text color={color} dimColor={color === undefined}>{mark}</Text>
        <Text color={color === NOW ? NOW : undefined} dimColor={dim}>{text}</Text>
      </Text>
    )
    const markOf = (status: AgentStatus): Marked => (status === 'running' ? { mark: `${SPIN[frame % SPIN.length]} `, color: NOW } : STATUS[status])
    const agentRow = (agent: Agent, indent: string) => {
      const { tokens, start, work, out, calls, tools } = agentNumbers(agent)
      const mark = markOf(agent.status)
      const numbers = [
        start !== undefined && { text: `${labels.agentStart} ${sizeText(start)}`, color: NOW },
        work !== undefined && { text: `${labels.agentWork} ${sizeText(work)}`, color: DONE },
        out > 0 && { text: `${labels.agentOut} ${sizeText(out)}`, color: DONE },
        calls > 0 && { text: `${labels.agentTools} ${calls}`, color: DONE },
      ].filter(part => part !== false)
      return (
        <Box flexDirection="column">
          {row(indent, mark, `${agentLine(agent)}${tokens > 0 ? `  ${sizeText(tokens)}` : ''}`, agent.status !== 'running')}
          {numbers.length > 0 && (
            <Text wrap="wrap">
              {`${indent}   `}
              {numbers.map((part, i) => <Text color={part.color}>{`${i > 0 ? '  ' : ''}${part.text}`}</Text>)}
            </Text>
          )}
          {tools.length > 0 && <Text wrap="wrap" dimColor>{`${indent}   ${tools.slice(0, 8).map(([tool, count]) => `${tool} ×${count}`).join('  ')}`}</Text>}
        </Box>
      )
    }
    const current = view.stage?.group
    const last = view.flow.length - 1
    const tallyText = ({ count, tokens, running }: Tally) => `${count}${tokens > 0 ? ` · ${sizeText(tokens)}` : ''}${running > 0 ? ` · ${labels.running} ${running}` : ''}`
    const agentsText = `${labels.agents} ${tallyText(view.agentTally)}`
    const folded = (list: List, count: number) => isFolded(folds.get(list), count)
    const header = (list: List, count: number, text: string) => (
      <Button
        key={`fold-${list}`}
        plain
        hover={{ underline: true }}
        onPress={() => {
          folds.set(list, !folded(list, count))
          $.ui.invalidate('ui.render')
        }}
      >
        <Text bold>{`${folded(list, count) ? '>' : '∨'} ${text}`}</Text>
      </Button>
    )
    const isStepsFolded = folded('steps', view.steps.length)
    const stepAgents = (text: string, agents: Agent[]) => {
      const { shown, rest } = foldStep(agents)
      if (rest.length === 0) return agents.map(agent => agentRow(agent, '     '))
      const isOpen = openSteps.has(text)
      const tokens = rest.reduce((n, agent) => n + agent.tokens, 0)
      return [
        ...shown.map(agent => agentRow(agent, '     ')),
        <Box key={`step-fold:${text}`}>
        <Button
          key={`fold-step:${text}`}
          plain
          hover={{ underline: true }}
          onPress={() => {
            if (!openSteps.delete(text)) openSteps.add(text)
            $.ui.invalidate('ui.render')
          }}
        >
          <Text dimColor>{`     ${isOpen ? '∨' : '>'} ${labels.earlier} ${rest.length}${tokens > 0 ? ` · ${sizeText(tokens)}` : ''}`}</Text>
        </Button>
        </Box>,
        ...(isOpen ? rest.map(agent => agentRow(agent, '     ')) : []),
      ]
    }
    const doneSteps = view.steps.filter(step => step.status === 'completed').length
    const isTaskList = view.steps.some(step => step.status !== undefined)

    const chips = MAIN_STAGES.map(stage => scoped(`stage/${stage}`, 0))

    const fold = (key: string) => () => {
      if (!opened.delete(key)) opened.add(key)
      $.ui.invalidate('ui.render')
    }
    const foldMark = (key: string) => (opened.has(key) ? '∨' : '>')
    const press = (key: string, text: string, onPress: () => void) =>
      pressed(
        <Button key={key} plain hover={{ underline: true }} onPress={onPress}>
          <Text>{text}</Text>
        </Button>,
      )
    const opener = (key: string, text: string) => press(`ctx-${key}`, `${foldMark(key)} ${text}`, fold(key))
    // A number in its light's color, last so the column lines up; before it, dim, what the system prompt overlay changed
    // and where a number that moved since the first reading started.
    const number = (tokens: number, color: string, strike: boolean, was?: number, tail = '', overlay?: number) => {
      const by = overlay !== undefined && Math.abs(overlay) >= 1 ? `overlay ${overlay < 0 ? '-' : '+'}${sizeText(Math.abs(overlay))}  ` : ''
      return (
        <Text color={color} strikethrough={strike}>
          {by !== '' && <Text dimColor>{by}</Text>}
          {was !== undefined && <Text dimColor>{`${sizeText(was)} → `}</Text>}
          {`${sizeText(tokens)}${tail && `  ${tail}`}`}
        </Text>
      )
    }
    const spread = (key: string, indent: number, left: unknown, right?: unknown) => (
      <Box key={key} justifyContent="space-between" paddingLeft={indent}>
        {left as never}
        {right as never}
      </Box>
    )
    const lineOf = (line: Line, i: number) => {
      switch (line.kind) {
        case 'cut':
          return spread(
            `ctx-row:cat:${line.key}`,
            2,
            <Text wrap="truncate-middle" dimColor={line.isDeferred}>{line.key in CUT_LABEL ? labels[CUT_LABEL[line.key] as keyof typeof labels] : line.name}</Text>,
            number(line.tokens, line.key === 'messages' ? DONE : NOW, line.isDeferred, line.was, line.tail, line.overlay),
          )
        case 'light':
          return spread(`ctx-row:${line.light}`, 2, opener(line.light, `${LIGHT[line.light].dot} ${labels[line.light]} ${line.count}`), number(line.tokens, LIGHT[line.light].color, line.light === 'waiting'))
        case 'group':
          return spread(`ctx-row:${line.light}/${line.group}`, 4, opener(`${line.light}/${line.group}`, `${labels[GROUP_LABEL[line.group]]} ${line.count}`), number(line.tokens, LIGHT[line.light].color, line.light === 'waiting'))
        case 'item':
          return spread(`ctx-item:${i}`, 6, <Text wrap="truncate-middle">{line.labelKey ? labels[line.labelKey] : line.label}</Text>, number(line.tokens, LIGHT[line.light].color, line.light === 'waiting', line.was, '', line.overlay))
        case 'kid':
          return spread(
            `ctx-kid:${i}`,
            10,
            <Text wrap="truncate-middle" dimColor>{line.label}</Text>,
            line.bare ? undefined : <Text dimColor strikethrough={!line.isLoaded}>{sizeText(line.tokens)}</Text>,
          )
        case 'more':
          return (
            <Box key={`ctx-more:${i}`} paddingLeft={line.under === 'kids' ? 10 : 6}>
              <Text dimColor>{`… +${line.count}`}</Text>
            </Box>
          )
        case 'hidden':
          return tipped('ui/hidden', 4, spread('ctx-row:hidden', 2, opener('hidden', `${labels.hidden} ${line.count}${labels.unit}`)))
        case 'hiddenItem':
          return spread(`ctx-item:${i}`, 6, <Text wrap="truncate-middle">{line.name}</Text>, <Text dimColor>{line.count === 0 ? labels.wholeServer : String(line.count)}</Text>)
      }
    }
    const point = now && (compaction.isAutoOn && compaction.disabledBy === undefined ? now.point : now.max)
    const contextCard = now !== undefined && point !== undefined && (
      <Box key="ctx" flexDirection="column" marginBottom={1}>
        {tipped(
          'ui/context',
          0,
          <Box key="ctx-line:usage" flexDirection="row" flexWrap="wrap">
            <Text bold>{labels.context}</Text>
            <Text> </Text>
            <Text>{now.tokens === undefined ? `— / ${sizeText(point)}` : `${sizeText(now.tokens)} / ${sizeText(point)} (${Math.round((100 * now.tokens) / point)}%)`}</Text>
          </Box>,
        )}
        <Box key="ctx-bar" width="100%" height={1} backgroundColor={TRACK}>
          <Box key="ctx-bar:fill" width={fillOf(now.tokens, point)} height={1} backgroundColor={LEVEL[levelOf(now.tokens, point)]} />
        </Box>
        {tipped(
          'ui/context parts',
          2,
          <Box key="ctx-line:parts">{opener('parts', labels.parts)}</Box>,
        )}
        {opened.has('parts') && reading !== undefined && [
          tipped(
            'ui/context buttons',
            4,
            <Box key="ctx-line:buttons" flexDirection="row" flexWrap="wrap" paddingLeft={2}>
              {press('ctx-expand', labels.expandAll, () => {
                opened = new Set(EVERY_KEY)
                $.ui.invalidate('ui.render')
              })}
              <Text> </Text>
              {press('ctx-fold', labels.foldAll, () => {
                opened = new Set(['parts'])
                $.ui.invalidate('ui.render')
              })}
              <Text> </Text>
              {press('ctx-detail', detail ? labels.detailOn : labels.detailOff, () => {
                detail = !detail
                $.ui.invalidate('ui.render')
              })}
            </Box>,
          ),
          ...linesOf({ reading, hidden: parts?.hidden, start: firstReading, opened, detail, point, overlay: sent?.overlay }).map(lineOf),
        ]}
      </Box>
    )

    const pane = (
      <Box flexDirection="column">
        {contextCard}
        {tipped(
          view.stage?.key,
          0,
          <Text bold wrap="wrap">
            {view.stage ? `${labels[view.stage.group]} · ${view.stage.name}` : labels.noStage}
          </Text>,
        )}
        <Box flexDirection="row" flexWrap="wrap">
          {MAIN_STAGES.map((stage, i) => (
            <Text bold={stage === current} color={stage === current ? NOW : undefined} dimColor={stage !== current} hover={chips[i]?.on}>
              {`${i > 0 ? ' › ' : ''}${labels[stage]}`}
            </Text>
          ))}
        </Box>
        {chips.map(chip => chip.card)}
        {view.steps.length > 0 && (
          <Box flexDirection="column" marginTop={1}>
            {tipped('ui/steps', 2, header('steps', view.steps.length, `${labels.steps} ${isTaskList ? `${doneSteps}/` : ''}${view.steps.length}`))}
            {view.steps
              .filter(step => !isStepsFolded || step.status === 'in_progress' || step.agents.some(agent => agent.status === 'running'))
              .map(step => (
                <Box flexDirection="column">
                  {row(' ', STEP[step.status ?? 'outline'], step.text, step.status === 'completed')}
                  {stepAgents(step.text, step.agents)}
                </Box>
              ))}
          </Box>
        )}
        <Box flexDirection="column" marginTop={1}>
          {view.flow.length > 0 &&
            tipped(
              'ui/flow',
              0,
            <Text wrap="wrap">
              {`${labels.flow}  `}
              {view.flow.map((entry, i) => [
                `${i > 0 ? ' → ' : ''}${entry.name} `,
                <Text color={i === last ? NOW : DONE}>{i === last ? '●' : '✓'}</Text>,
              ])}
              {view.next.map(entry => ` → ${nameOf(entry)}`)}
            </Text>,
            )}
          {tipped('ui/turn', 0, <Text wrap="wrap" color={NOW}>{`${labels.turn}  ${names(view.active)}`}</Text>)}
        </Box>
        {view.agentTally.count > 0 && (
          <Box flexDirection="column" marginTop={1}>
            {tipped(
              'ui/agents',
              2,
              // Subagents all under steps fold with the steps.
              view.agents.length > 0 ? header('agents', view.agents.length, agentsText) : <Text bold>{agentsText}</Text>,
            )}
            {view.agents.filter(agent => !folded('agents', view.agents.length) || agent.status === 'running').map(agent => agentRow(agent, '  '))}
          </Box>
        )}
        {view.runs.length > 0 && (
          <Box flexDirection="column" marginTop={1}>
            {tipped('ui/runs', 2, header('runs', view.runs.length, `claude -p ${tallyText(view.runTally)}`))}
            {view.runs.filter(run => !folded('runs', view.runs.length) || run.status === 'running').map(run => (
              <Box flexDirection="column">
                {row('  ', markOf(run.status), `${runLine(run, clockNow, labels)}${(run.tokens ?? 0) > 0 ? `  ${sizeText(run.tokens!)}` : ''}`, run.status !== 'running')}
                {run.description !== '' && <Text wrap="truncate" dimColor>{`     ${run.description}`}</Text>}
              </Box>
            ))}
          </Box>
        )}
        <Box flexDirection="column" marginTop={1}>
          {tipped(
            'ui/all',
            2,
            <Button key="all" plain hover={{ underline: true }} onPress={toggle('all')}>
              {`${unfolded.has('all') ? '∨' : '>'} ${labels.all} ${seen.session.size}/${catalog.size}`}
            </Button>,
          )}
          {unfolded.has('all') &&
            view.groups.map(({ group, entries }) => {
              return (
                <Box flexDirection="column">
                  {tipped(
                    tips[`stage/${group}`] === undefined ? 'ui/group' : `stage/${group}`,
                    4,
                    <Button key={`g-${group}`} plain hover={{ underline: true }} onPress={toggle(group)}>
                      {`  ${unfolded.has(group) ? '∨' : '>'} ${labels[group]} ${entries.filter(x => x.mark !== 'idle').length}/${entries.length}`}
                    </Button>,
                  )}
                  {unfolded.has(group) && entries.map(({ entry, mark }) => tipped(entry.key, 6, row('    ', MARK[mark], entry.name, mark === 'idle')))}
                </Box>
              )
            })}
        </Box>
        <Box flexDirection="column" marginTop={1}>
          {tipped('ui/switches', 0, <Text bold>{labels.switches}</Text>)}
          <Box key="switch-legend" flexDirection="row">
            <Box key="mark" width={SQUARE}>{claudeMark}</Box>
            <Text dimColor>{labels.claudeCodeLegend}</Text>
          </Box>
          {(
            [
              ['', '', [{ rows: view.switches.sidebar }]],
              [labels.delegationName, 'ui/delegation', [{ rows: view.switches.delegation }]],
              [labels.sessionsName, 'ui/sessions', [{ rows: view.switches.sessions }]],
              [labels.autonomousName, 'ui/autonomous', [{ rows: view.switches.autonomous }]],
              [labels.checksName, 'ui/checks', [{ rows: view.switches.checks }]],
              [
                labels.autocompactName,
                'ui/autocompact',
                [
                  { rows: [...view.switches.compaction, view.switches.adaptive, ...(view.switches.thisSession ? [view.switches.thisSession] : [])] },
                  { title: labels.builtinSizes, tipKey: 'ui/builtin sizes', rows: view.switches.autocompact },
                  { title: labels.agentSizes, tipKey: 'ui/agent sizes', rows: view.switches.subagent },
                ],
              ],
              [labels.cacheName, 'ui/prompt cache', [{ rows: view.switches.cache }]],
              [labels.transcriptsName, 'ui/transcripts', [{ rows: view.switches.transcripts }]],
              [labels.modelsName, 'ui/models', [{ notes: view.switches.modelsNote, rows: view.switches.models }]],
              [labels.callsName, 'ui/claude calls', [{ notes: view.switches.claudeCallsNote, rows: view.switches.claudeCalls }]],
              [labels.desktopName, 'ui/desktop', [{ rows: view.switches.desktop }]],
            ] as [string, string, { title?: string; tipKey?: string; notes?: readonly string[]; rows: SwitchRow[] }[]][]
          ).filter(([title, , groups]) => title !== '' || groups.some(group => group.rows.length > 0)).map(([title, headKey, groups], i) => {
            return (
            <Box key={`switches-${i}`} flexDirection="column" paddingLeft={2} marginTop={i > 0 ? 1 : 0}>
              {title !== '' &&
                tipped(
                  headKey,
                  2,
                  <Box key={`switch-head:${title}`}>
                    <Text bold color={HEAD} wrap="wrap">
                      {title}
                    </Text>
                  </Box>,
                )}
              {groups.flatMap(({ title: sub, tipKey, notes, rows }) => {
                return [
                ...(sub
                  ? [
                      tipped(
                        tipKey,
                        4,
                        <Box key={`switch-sub:${title}:${sub}`} paddingLeft={2}>
                          <Text color={HEAD} wrap="wrap">
                            {sub}
                          </Text>
                        </Box>,
                      ),
                    ]
                  : []),
                ...(notes ?? []).map(note => (
                  <Box key={`switch-note:${title}:${note}`} paddingLeft={2}>
                    <Text dimColor wrap="wrap">
                      {note}
                    </Text>
                  </Box>
                )),
                ...rows.flatMap((row: SwitchRow) => {
                  const hint = row.hint ? <Text dimColor>{` ${row.hint}`}</Text> : null
                  const why = refused !== undefined && (refused.line === row.edit?.line || refused.line === row.extra?.edit?.line) ? refused.reason : undefined
                  const id = `${title}:${sub ?? notes?.[0] ?? ''}:${row.name}`
                  const inset = sub ? 4 : 2
                  return [
                    tipped(
                      switchTip(row),
                      inset + 2,
                    <Box key={`switch:${id}`} flexDirection="row" paddingLeft={inset - SQUARE}>
                      <Box flexDirection="row" width={switchNameWidth(view.switches) - inset + SQUARE}>
                        <Box key="mark" width={SQUARE}>{row.isClaudeCode ? claudeMark : null}</Box>
                        <Text dimColor>{`${row.name}:`}</Text>
                      </Box>
                      {row.unreadable !== undefined ? (
                        <Text wrap="wrap">
                          <Text color={FAILED}>{`${row.unreadable} → ${row.value}`}</Text>
                          {hint}
                        </Text>
                      ) : (
                        <Box flexDirection="row" flexWrap="wrap">
                          {controls(row)}
                          {hint}
                        </Box>
                      )}
                    </Box>,
                    ),
                    ...(row.unreadable !== undefined && row.edit
                      ? [
                          <Box key={`fix:${id}`} flexDirection="row" flexWrap="wrap" paddingLeft={switchNameWidth(view.switches)}>
                            {controls(row)}
                          </Box>,
                        ]
                      : []),
                    ...(why !== undefined
                      ? [
                          <Box key={`refused:${id}`} paddingLeft={switchNameWidth(view.switches)}>
                            <Text color={FAILED} wrap="wrap">{`${labels.notSaved} ${why}`}</Text>
                          </Box>,
                        ]
                      : []),
                    ...(row.problem !== undefined
                      ? [
                          <Box key={`switch-problem:${id}`} paddingLeft={switchNameWidth(view.switches)}>
                            <Text color={FAILED} wrap="wrap">{row.problem}</Text>
                          </Box>,
                        ]
                      : []),
                  ]
                }),
              ]
              })}
            </Box>
            )
          })}
        </Box>
      </Box>
    )
    // A field whose row is gone closes, so its row coming back does not open it.
    if (editing !== undefined && !drawn.has(editing)) editing = undefined
    return pane
  })
}
