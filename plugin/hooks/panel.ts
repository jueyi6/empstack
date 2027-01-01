import { promptHead } from './lib/child-runs.mjs'
import type { ChildRecord } from './lib/child-runs.mjs'
import { languageOf } from './lib/language-names.mjs'
import { PLAN_TOOLS, emptyPlan, planItems, planStep } from './lib/plan.mjs'
import type { Plan } from './lib/plan.mjs'
import { readKeys } from './lib/own-files.mjs'
import { NEXT, STAGES, nextLine, slug, stageTitles } from './lib/stages.mjs'
import { currentModels } from './lib/current-models.mjs'
import { switchLine } from './lib/switch-line.mjs'
import { CLAUDE_CALLS, COMPANIES, EFFORTS, MODELS, READERS, READER_EFFORTS, SETTING_OPTIONS, SKILL_CHECK, WORKER, checkDaysName, guestOf, isAgentAutocompactLine, parseSwitches, sizeName } from './lib/switchboard.mjs'
import type { AutocompactSize, Company, Model, SettingKey, SwitchValue, Switchboard } from './lib/switchboard.mjs'

// How long Claude Code keeps the prompt cache: '' while no env or settings value sets it, then 5m on an API key and, for a session's own requests on a subscription, 1h.
// A time an env var or FORCE_PROMPT_CACHING_5M sets outranks settings.json, so its row has nothing to edit.
export type CacheTtl = { main: string; sub: string; isMainSet?: boolean; isSubSet?: boolean }
export type KeptDays = { cleanupPeriodDays: number; desktopSessionCleanupPeriodDays: number }
export const CACHE_TTLS = ['5m', '1h'] as const
// `isEnvSet`: a shell variable decides, so the row has nothing to edit.
export type Suggestions = { isOn: boolean; isEnvSet?: boolean }
// Claude Code's compaction switches (2.1.335). `disabledBy` is DISABLE_COMPACT or DISABLE_AUTO_COMPACT, which outrank both settings; `minTokens` is the context idle compaction needs, which only a value in settings.json's env block lets the sidebar edit.
export type Compaction = { isAutoOn: boolean; isIdleOn: boolean; disabledBy?: string; minTokens: number; isMinFromShell: boolean }
export const IDLE_MIN_TOKENS = 200_000
const IDLE_FLOOR = 100_000
const isTrue = (value: unknown) => (typeof value === 'boolean' ? value : ['1', 'true', 'yes', 'on'].includes(String(value ?? '').trim().toLowerCase()))

export function compactionOf(autoCompactEnabled: unknown, idleCompaction: unknown, env: Record<string, unknown>, isMinFromShell = false): Compaction {
  const disabledBy = ['DISABLE_COMPACT', 'DISABLE_AUTO_COMPACT'].find(name => isTrue(env[name]))
  const min = String(env.CLAUDE_CODE_IDLE_COMPACT_MIN_TOKENS ?? '').trim()
  return {
    isAutoOn: autoCompactEnabled !== false,
    isIdleOn: idleCompaction !== false,
    ...(disabledBy && { disabledBy }),
    minTokens: Math.max(IDLE_FLOOR, /^\d+$/.test(min) && Number(min) >= 1 ? Number(min) : IDLE_MIN_TOKENS),
    isMinFromShell,
  }
}

// Why idle compaction that is on cannot fire: the first of Claude Code's settings gates, in its order. A context under the floor is left out: it changes every turn and is not a setting to fix.
export function idleBlock(compaction: Compaction, mainTtl: string, labels: Labels): string | undefined {
  if (!compaction.isIdleOn) return undefined
  if (compaction.disabledBy) return compaction.disabledBy
  if (!compaction.isAutoOn) return labels.autoCompactOff
  if (mainTtl !== '1h') return labels.mainCacheNot1h
  return undefined
}

export type SessionAutocompact = { model: string; size: number; isSessionOnly: boolean; autocompact: Record<Model, AutocompactSize> & Partial<Record<string, AutocompactSize>> }
// What a Connect button connects: a company's models, or the Google plan that runs Gemini subagents (agy.ts).
export type Linked = Company | 'antigravity'
// Each company whose models the person has: its default model, and all of them.
// Where connect.mjs stands while it connects a company.
export type LinkStep =
  | { at: 'starting' | 'installing' | 'checking' | 'asking' }
  | { at: 'browser'; url: string; code?: string }
  | { at: 'key'; url: string; watches: boolean; refused?: string }
// `asking`: the company's bridge starts; nothing is left to cancel.
export type Link = LinkStep | { at: 'on'; note?: string } | { at: 'off'; installs?: boolean; trouble?: string }
export type Guests = Partial<Record<Company, { id?: string; models?: readonly string[]; images?: readonly string[]; link?: Link }>> & { antigravity?: { link: Link } }

const GROUPS = [...STAGES, 'Skills', 'Principles', 'TokenEconomizer'] as const
export type Group = (typeof GROUPS)[number]

export type Outline = { steps: string[]; next: string[] }
// key is `playbook/<file name>`, `skill/<folder>`, or `stage/<stage>` for a stage a Next line names.
export type Entry = { key: string; name: string; group: Group; outline?: Outline }
export type Catalog = Map<string, Entry>

export type AgentStatus = 'running' | 'completed' | 'failed' | 'stopped'
// `label` is the switch the brief names, else the description. `effort`, `tokens` (its latest request's input and
// all its output) and `out` come later from the engine's agent list; `start`, its first request's input, from its transcript.
export type Agent = {
  id: string
  label: string
  type: string
  model: string
  effort: string | undefined
  status: AgentStatus
  step: string | undefined
  tokens: number
  out: number
  start: number | undefined
  calls: Record<string, number>
  // The subagent that started it, or the workflow run.
  parent?: string
  workflow?: string
}
export type Spawn = { id: string; prompt: string; description: string; type: string; model: string; parent?: string; workflow?: string }
// A Bash or PowerShell call that starts `claude`, by its tool_use_id. `task` is its background task once it has one; `end` comes with the call's answer or, for a task, its notification.
// `session` is the session id the run writes its transcript under: the one its command names, else the transcript that starts with its `prompt`; `tokens` is read from that transcript.
export type Run = {
  id: string
  calls: { model?: string; effort?: string }[]
  description: string
  start: number
  end: number | undefined
  status: AgentStatus
  task: string | undefined
  session?: string
  prompt?: string
  tokens?: number
  // The transcript a started run's record names; `isGuessed` marks an end set because no shell call was left to run it.
  transcript?: string
  isGuessed?: boolean
}

// Anything else the session has running beside it: a background command, a monitor, a workflow, a session it started, or a task of a kind only
// Claude Code's own list names. `isGuessed`: it was gone from that list, or its session closed, with no word of how it ended.
export type Job = { id: string; kind: string; label: string; start: number; end?: number; status: AgentStatus; toolUse?: string; isGuessed?: boolean }

export type StepStatus = 'pending' | 'in_progress' | 'completed'
export type Step = { text: string; status: StepStatus }

// `gone`: what the caps let go, kept in the totals.
export type Gone = { count: number; tokens: number }
export type Tally = Gone & { running: number }
export type Seen = { session: Set<string>; turn: Set<string>; flow: string[]; plan: Plan; agents: Map<string, Agent>; runs: Map<string, Run>; jobs: Map<string, Job>; gone: { agents: Gone; runs: Gone; jobs: Gone } }

export type Mark = 'active' | 'used' | 'idle'
// `status` is undefined for a playbook step, which no task list tracks.
export type StepView = { text: string; status: StepStatus | undefined; agents: Agent[] }
// A Switches row: `name: value` plus a hint such as `(next session)`. `unreadable` is the value as the file writes it when it does not read; `value` is then what it counts as.
// The system prompt overlay, on but not working: a 400 stopped it, or its table barely matches this Claude Code and setup.
export type OverlayHealth = 'refused' | 'weak'

export type SwitchRow = {
  name: string
  value: string
  options?: readonly string[]
  // Values too long for a row, listed under it while its field is open.
  hint?: string
  unreadable?: string
  problem?: string
  edit?: SwitchEdit
  // Claude Code applies it from settings.json; the rest are the switchboard's.
  isClaudeCode?: true
  link?: { company: Linked; now: Link }
  extra?: { value: string; isWarning?: boolean; opens?: true; edit?: { kind: 'idleMin' | 'reader'; line: string; text: string } | ValueEdit }
  // What a press on the value opens: a list for each part of it. isFree also takes a typed one.
  lists?: { parts: readonly Part[]; isFree?: true }
}
// `none` is the option that leaves the part unwritten. `under` is the company in the first list whose models this list holds: one of them is written in the company's place.
export type Part = { value: string; options: readonly string[]; none?: string; under?: string }
// A switch whose typed value lib/switchboard.mjs checks and words (`lineValue`).
type ValueEdit = { kind: 'value'; line: 'skill pruning sessions' | 'memory check'; text: string }
export type SwitchEdit =
  | ValueEdit
  | { kind: 'option'; line: string }
  | { kind: 'session' | 'autocompact' | 'subagent' | 'seat' | 'guest' | 'image' | 'retention' | 'idleMin' | 'reader'; line: string; text: string }
  | { kind: 'cache'; line: 'promptCacheTtl' | 'subagentPromptCacheTtl' }
  | { kind: 'compaction'; line: 'autoCompactEnabled' | 'idleCompaction' }
  | { kind: 'suggestions'; line: 'promptSuggestionEnabled' }
  | { kind: 'archive'; line: 'auto_archive_on_pr_close' }
export type Uncopied = { unreadable: readonly string[] } | { refused: string } | { sameName: true }
export type SwitchesView = {
  sidebar: SwitchRow[]
  delegation: SwitchRow[]
  sessions: SwitchRow[]
  autonomous: SwitchRow[]
  checks: SwitchRow[]
  guests: SwitchRow[]
  compaction: SwitchRow[]
  adaptive: SwitchRow
  adaptiveIdle: SwitchRow
  thisSession: SwitchRow | undefined
  autocompact: SwitchRow[]
  // The other companies' models with no size of their own.
  unsized: SwitchRow[]
  cache: SwitchRow[]
  transcripts: SwitchRow[]
  suggestions: SwitchRow[]
  subagent: SwitchRow[]
  modelsNote: readonly string[]
  claudeCalls: SwitchRow[]
  claudeCallsNote: readonly string[]
  models: SwitchRow[]
  desktop: SwitchRow[]
}
export type View = {
  stage: Entry | undefined
  steps: StepView[]
  next: Entry[]
  flow: Entry[]
  active: Entry[]
  agents: Agent[]
  runs: Run[]
  jobs: Job[]
  agentTally: Tally
  runTally: Tally
  jobTally: Tally
  groups: { group: Group; entries: { entry: Entry; mark: Mark }[] }[]
  switches: SwitchesView
}


const MAX_AGENTS = 1000
const MAX_RUNS = 1000
// Under a step, finished subagents past this many fold.
const STEP_DONE = 2
const FOLD_AT = 5
const MAX_FLOW = 6
const MAX_STEP = 80

const skillGroup = (folder: string): Group =>
  folder.startsWith('principle-') ? 'Principles' : folder.startsWith('te-') ? 'TokenEconomizer' : 'Skills'

const plain = (text: string): string => text.replace(/\[([^\]]*)\]\([^)]*\)/g, '$1').replace(/[*`]/g, '').trim()

function stepLead(step: string): string {
  const lead = plain(/^\*\*(.+?)\*\*/.exec(step)?.[1] ?? step.split(/(?<=[.:])\s/)[0] ?? step)
    .replace(/\s*\([^()]*\.md\)/g, '')
    .replace(/[.:]$/, '')
  return lead.length > MAX_STEP ? `${lead.slice(0, MAX_STEP - 1)}…` : lead
}

export function outlineOf(playbook: string): Outline {
  const steps: string[] = []
  for (const m of playbook.matchAll(/^(\d+)\. +(.+)$/gm)) {
    if (Number(m[1]) === steps.length + 1) steps.push(stepLead(m[2] ?? ''))
    else if (steps.length > 0) break
  }
  const last = nextLine(playbook)
  const next = last.startsWith(NEXT) ? [...last.slice(NEXT.length).matchAll(/\*\*([^*]+)\*\*/g)].map(m => m[1] ?? '') : []
  return { steps, next }
}

export function catalogOf(entry: string, skills: string[], playbooks: Map<string, string> = new Map()): Catalog {
  const catalog: Catalog = new Map()
  const add = (entry: Entry) => catalog.set(entry.key, entry)
  for (const [stage, titles] of stageTitles(entry) as [Group, string[]][])
    for (const title of titles) {
      const text = playbooks.get(slug(title))
      add({ key: `playbook/${slug(title)}`, name: title, group: stage, ...(text !== undefined && { outline: outlineOf(text) }) })
    }
  for (const folder of [...skills].sort())
    add({ key: `skill/${folder}`, name: folder.replace(/^principle-/, ''), group: skillGroup(folder) })
  return catalog
}

function nextEntry(catalog: Catalog, name: string): Entry | undefined {
  const stage = STAGES.find(s => s === name)
  if (stage) return { key: `stage/${stage}`, name: stage, group: stage }
  return catalog.get(`playbook/${slug(name)}`) ?? catalog.get(`skill/${slug(name)}`)
}

export const skillKey = (skill: string, plugin: string): string | undefined =>
  skill.startsWith(`${plugin}:`) ? `skill/${skill.slice(plugin.length + 1)}` : undefined

export type List = 'steps' | 'agents' | 'runs' | 'jobs'
// Until pressed, a list folds once it grows past FOLD_AT.
export const isFolded = (choice: boolean | undefined, count: number) => choice ?? count > FOLD_AT

export const unseen = (): Seen => ({ session: new Set(), turn: new Set(), flow: [], plan: emptyPlan(), agents: new Map(), runs: new Map(), jobs: new Map(), gone: { agents: { count: 0, tokens: 0 }, runs: { count: 0, tokens: 0 }, jobs: { count: 0, tokens: 0 } } })

// A subagent's read counts as opened, but only the main session moves the stage and the flow.
export function note(seen: Seen, key: string, isMain: boolean): boolean {
  const isNew = !seen.turn.has(key)
  seen.session.add(key)
  seen.turn.add(key)
  if (!isMain || !key.startsWith('playbook/') || seen.flow.at(-1) === key) return isNew
  seen.flow = [...seen.flow, key].slice(-MAX_FLOW)
  return true
}

export function newTurn(seen: Seen): boolean {
  const had = seen.turn.size > 0
  seen.turn.clear()
  return had
}

export function planned(seen: Seen, tool: string, input: unknown, result?: unknown): void {
  const task = tool === 'TaskUpdate' ? seen.plan.tasks.get(String((input as { taskId?: unknown } | undefined)?.taskId)) : undefined
  const before = task?.content
  planStep(seen.plan, tool, input, (result as { result?: { task?: { id?: unknown } } } | undefined)?.result?.task?.id)
  if (task && typeof task.content === 'string' && task.content !== before)
    for (const agent of seen.agents.values()) if (agent.step === before) agent.step = task.content
}

const STEP_STATUSES: readonly unknown[] = ['pending', 'in_progress', 'completed']

const planSteps = (seen: Seen): Step[] =>
  planItems(seen.plan).flatMap(({ content, status }) =>
    typeof content === 'string' && STEP_STATUSES.includes(status) ? [{ text: content, status: status as StepStatus }] : [],
  )

export function spawned(seen: Seen, spawn: Spawn): void {
  const { id, type, parent, workflow } = spawn
  const label = switchLine(spawn.prompt) || spawn.description
  const step = planSteps(seen).find(step => step.status === 'in_progress')?.text
  seen.agents.set(id, { id, label, type, model: spawn.model.replace(/^claude-/, ''), effort: undefined, status: 'running', step, tokens: 0, out: 0, start: undefined, calls: {}, ...(parent !== undefined && { parent }), ...(workflow !== undefined && { workflow }) })
  capped(seen.agents, MAX_AGENTS, seen.gone.agents)
}

// A follow-up message runs a finished subagent on, so its row goes on too. False where there is no row.
export function resumed(seen: Seen, id: string): boolean {
  const agent = seen.agents.get(id)
  if (agent) agent.status = 'running'
  return agent !== undefined
}

// Past the limit the oldest finished one goes, else the oldest.
function capped(map: Map<string, { id: string; status: AgentStatus; tokens?: number }>, max: number, gone: Gone) {
  while (map.size > max) {
    const all = [...map.values()]
    const old = all.find(item => item.status !== 'running') ?? all[0]
    if (!old) return
    map.delete(old.id)
    gone.count++
    gone.tokens += old.tokens ?? 0
  }
}

const tally = (items: { status: AgentStatus; tokens?: number }[], gone: Gone): Tally => ({
  count: gone.count + items.length,
  tokens: items.reduce((n, item) => n + (item.tokens ?? 0), gone.tokens),
  running: items.filter(item => item.status === 'running').length,
})

export function foldStep(agents: Agent[]): { shown: Agent[]; rest: Agent[] } {
  const done = new Set(agents.filter(agent => agent.status !== 'running').slice(STEP_DONE))
  return { shown: agents.filter(agent => !done.has(agent)), rest: [...done] }
}

// Each subagent followed by those it started, and how deep it stands under those of `agents` above it. For rows shown together, `agents` is those rows alone.
export function nested(agents: Agent[]): { agents: Agent[]; depths: Map<string, number> } {
  const ids = new Set(agents.map(agent => agent.id))
  const under = new Map<string, Agent[]>()
  for (const agent of agents) {
    const parent = agent.parent !== undefined && ids.has(agent.parent) ? agent.parent : ''
    under.set(parent, [...(under.get(parent) ?? []), agent])
  }
  const depths = new Map<string, number>()
  const walk = (parent: string, depth: number): Agent[] =>
    (under.get(parent) ?? []).flatMap(agent => {
      if (depths.has(agent.id)) return []
      depths.set(agent.id, depth)
      return [agent, ...walk(agent.id, depth + 1)]
    })
  return { agents: walk('', 0), depths }
}

// Puts back the subagents that `rows` told nothing of, oldest first by `times`.
export function restored(seen: Seen, found: (Spawn & { status: AgentStatus; effort?: string })[], times: Map<string, number>): void {
  for (const { status, effort, ...spawn } of found) {
    if (seen.agents.has(spawn.id)) continue
    spawned(seen, spawn)
    Object.assign(seen.agents.get(spawn.id) ?? {}, { status, effort, step: undefined })
  }
  const sorted = [...seen.agents.values()].sort((a, b) => (times.get(a.id) ?? Infinity) - (times.get(b.id) ?? Infinity) || 0)
  seen.agents.clear()
  for (const agent of sorted) seen.agents.set(agent.id, agent)
}

export function ranClaude(seen: Seen, run: Pick<Run, 'id' | 'calls' | 'description' | 'start' | 'session' | 'prompt'>): void {
  seen.runs.set(run.id, { ...run, end: undefined, status: 'running', task: undefined })
  capped(seen.runs, MAX_RUNS, seen.gone.runs)
}

export function startedJob(seen: Seen, job: Pick<Job, 'id' | 'kind' | 'label' | 'start' | 'toolUse'>): void {
  seen.jobs.set(job.id, { ...job, label: job.label.trim().split('\n')[0] ?? '', status: 'running' })
  capped(seen.jobs, MAX_RUNS, seen.gone.jobs)
}

function endJob(job: Job, status: Exclude<AgentStatus, 'running'>, end: number | undefined, isGuessed?: boolean) {
  Object.assign(job, { status, end, isGuessed })
}

// Claude Code's list of what runs in the background as a turn ends. It is whole, so what it lacks has ended, a monitor that expired for one.
// Subagents and `claude -p` runs have rows of their own; a nested session is the desktop app's and never in it.
const LISTED_KIND: Record<string, string> = { shell: 'command' }
export type ListedTask = { id: string; type: string; description?: string; command?: string }
export function listedJobs(seen: Seen, tasks: readonly ListedTask[], at: number): boolean {
  const before = JSON.stringify([...seen.jobs.values()])
  const ids = new Set(tasks.map(({ id }) => id))
  const runTasks = new Set([...seen.runs.values()].map(run => run.task))
  for (const { id, type, description, command } of tasks) {
    const job = seen.jobs.get(id)
    if (job) Object.assign(job, { status: 'running', end: undefined, isGuessed: undefined })
    else if (type !== 'subagent' && !seen.agents.has(id) && !runTasks.has(id)) startedJob(seen, { id, kind: LISTED_KIND[type] ?? type, label: description || command || '', start: at })
  }
  for (const job of seen.jobs.values()) if (job.status === 'running' && job.kind !== 'session' && !ids.has(job.id)) endJob(job, 'completed', at, true)
  return JSON.stringify([...seen.jobs.values()]) !== before
}

// Sessions this one started, by the desktop app's id, that are at work now. One that waits for its next message has done what it was asked,
// but for a new one, which takes a while to begin.
const BEGINS_MS = 30_000
export function sessionJobs(seen: Seen, working: ReadonlySet<string>, at: number): boolean {
  let isChanged = false
  for (const job of seen.jobs.values()) {
    if (job.kind !== 'session') continue
    const isWorking = working.has(job.id)
    if (isWorking) job.isGuessed = undefined
    if (isWorking === (job.status === 'running')) continue
    if (isWorking) Object.assign(job, { status: 'running', end: undefined })
    else if (at - job.start < BEGINS_MS) continue
    // One that ended while this session was closed did so at a time unknown.
    else endJob(job, 'completed', job.isGuessed ? undefined : at)
    isChanged = true
  }
  return isChanged
}

// The jobs an earlier process of this session wrote down. Those still running then died with it, but for a nested session, which has a process of its own.
export function keptJobs(seen: Seen, text: string): void {
  let jobs: Job[]
  try {
    jobs = JSON.parse(text)
  } catch {
    return
  }
  const now = [...seen.jobs.values()]
  seen.jobs.clear()
  for (const job of jobs) seen.jobs.set(job.id, job.status === 'running' ? { ...job, status: job.kind === 'session' ? 'running' : 'stopped', isGuessed: true } : job)
  for (const job of now) seen.jobs.set(job.id, job)
}

const KINDS: Record<string, 'jobMonitor' | 'jobWorkflow' | 'jobSession'> = { monitor: 'jobMonitor', workflow: 'jobWorkflow', session: 'jobSession' }
export function jobLine(job: Job, now: number, labels: Labels = LABELS.English): string {
  const kind = KINDS[job.kind]
  const start = new Date(job.start)
  const end = job.status === 'running' ? now : job.end
  return [
    job.kind !== 'command' && (kind ? labels[kind] : job.kind),
    job.label,
    `${two(start.getHours())}:${two(start.getMinutes())}`,
    end !== undefined && elapsedText(end - job.start),
  ].filter(Boolean).join(' · ')
}

const SLACK = 5000
const CHILD = 'child:'
const covers = (run: Run, at: number) => run.start <= at + SLACK && (run.end === undefined || run.end >= at - SLACK)

// A started run's record joins the row of the shell call whose command named its session or, unnamed, its prompt; a call
// whose command gave no prompt (stdin, a loop) takes the first child that started while it ran. Any other is a run of its own.
// Its end ends a run of one call; a call that runs more is ended by its answer.
export function childRan(seen: Seen, record: ChildRecord): boolean {
  const runs = [...seen.runs.values()]
  const free = runs.filter(run => run.session === undefined && covers(run, record.start))
  const prompt = record.prompt
  const run =
    runs.find(run => run.session === record.session) ??
    free.find(run => run.prompt !== undefined && prompt !== undefined && prompt.startsWith(promptHead(run.prompt))) ??
    free.find(run => run.prompt === undefined)
  if (!run) {
    const firstLine = prompt?.split('\n')[0] ?? ''
    seen.runs.set(`${CHILD}${record.session}`, {
      id: `${CHILD}${record.session}`,
      calls: [{ model: record.model }],
      description: firstLine,
      start: record.start,
      end: record.end,
      status: record.end === undefined ? 'running' : 'completed',
      task: undefined,
      session: record.session,
      prompt,
      transcript: record.transcript,
    })
    capped(seen.runs, MAX_RUNS, seen.gone.runs)
    return true
  }
  const before = JSON.stringify(run)
  run.session = record.session
  if (run.id.startsWith(CHILD) && run.calls[0]?.model === undefined) run.calls = [{ model: record.model }]
  if (record.transcript !== undefined) run.transcript = record.transcript
  if (record.end !== undefined && run.calls.length === 1 && (run.status === 'running' || run.isGuessed)) Object.assign(run, { status: 'completed', end: record.end, isGuessed: undefined })
  return JSON.stringify(run) !== before
}

// With no shell call left running, a child whose record never ended (killed, or its process gone) has stopped; a later end replaces this one.
export function childrenStopped(seen: Seen, at: number): boolean {
  let isChanged = false
  for (const run of seen.runs.values())
    if (run.id.startsWith(CHILD) && run.status === 'running') {
      Object.assign(run, { status: 'stopped', end: at, isGuessed: true })
      isChanged = true
    }
  return isChanged
}

// The tool's answer ends a run, but for one sent to the background, which runs on as its task.
export function answered(seen: Seen, id: string, out: { deny?: unknown; isError?: unknown; result?: unknown }, at: number): void {
  const run = seen.runs.get(id)
  if (run?.status !== 'running') return
  const result = out.result as { backgroundTaskId?: unknown; interrupted?: unknown } | undefined
  const status = out.deny !== undefined || out.isError ? 'failed' : result?.interrupted === true ? 'stopped' : 'completed'
  if (status === 'completed' && typeof result?.backgroundTaskId === 'string') run.task = result.backgroundTaskId
  else Object.assign(run, { status, end: at })
}

const NOTIFIED: Record<string, AgentStatus> = { completed: 'completed', failed: 'failed', killed: 'stopped', stopped: 'stopped' }
const tagOf = (block: string, tag: string) => new RegExp(`<${tag}>([^<]*)</${tag}>`).exec(block)?.[1]?.trim()

// The tasks that the notifications a prompt carries say have ended. One with no status tells of a task that goes on: it waits for input, or a monitor saw something.
export const endedTasks = (text: string) =>
  [...text.matchAll(/<task-notification>([\s\S]*?)<\/task-notification>/g)].flatMap(([, block = '']) => {
    const status = NOTIFIED[tagOf(block, 'status') ?? '']
    return status ? [{ status, task: tagOf(block, 'task-id'), toolUse: tagOf(block, 'tool-use-id') }] : []
  })

// Such an end ends the run that started the task.
export function notified(seen: Seen, text: string, at: number): boolean {
  let isChanged = false
  for (const { status, task, toolUse } of endedTasks(text)) {
    const job = [...seen.jobs.values()].find(job => (job.status === 'running' || job.isGuessed) && (job.id === task || (job.toolUse !== undefined && job.toolUse === toolUse)))
    if (job && status !== 'running') {
      endJob(job, status, job.end ?? at)
      isChanged = true
    }
    const run = [...seen.runs.values()].find(run => run.status === 'running' && (run.id === toolUse || (run.task !== undefined && run.task === task)))
    if (!run) continue
    Object.assign(run, { status, end: at })
    isChanged = true
  }
  return isChanged
}

const two = (n: number) => String(n).padStart(2, '0')
export function elapsedText(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000))
  if (s < 60) return `${s}s`
  if (s < 3600) return `${Math.floor(s / 60)}m ${two(s % 60)}s`
  return `${Math.floor(s / 3600)}h ${two(Math.floor(s / 60) % 60)}m`
}

export function runLine(run: Run, now: number, labels: Labels = LABELS.English): string {
  const models = run.calls.map(({ model, effort }) => [model?.replace(/^claude-/, '') || labels.defaultSize, effort].filter(Boolean).join(' '))
  const start = new Date(run.start)
  return `${models.join(', ')} · ${two(start.getHours())}:${two(start.getMinutes())} · ${elapsedText((run.end ?? now) - run.start)}`
}

// One window of a plan's limit, as Codex tells it: `resetsAt` is in seconds.
export type GptLimit = { usedPercent: number; windowDurationMins: number | null; resetsAt: number | null; scope?: string }
// The windows of the Claude plan, as Claude Code names them: a length, whose use it counts (`seven_day_opus`), or both. A gateway's `spend_limit` has no length.
const CLAUDE_WINDOW: Record<string, number> = { five_hour: 5 * 60, seven_day: 7 * 24 * 60 }
const CLAUDE_KIND = /^(five_hour|seven_day)?_?(.*?)(?:_limit)?$/
export const claudeLimits = (windows: readonly { kind: string; percentUsed: number; resetsAt?: string }[]): GptLimit[] =>
  windows.map(({ kind, percentUsed, resetsAt }) => {
    const at = Date.parse(resetsAt ?? '')
    const [, length = '', scope = ''] = CLAUDE_KIND.exec(kind) ?? []
    return { usedPercent: percentUsed, windowDurationMins: CLAUDE_WINDOW[length] ?? null, resetsAt: Number.isNaN(at) ? null : at / 1000, ...(scope && { scope: scope.replaceAll('_', ' ') }) }
  })
const DAY = 24 * 60
const NEAR_LIMIT = 80

const timeText = (at: Date) => `${two(at.getHours())}:${two(at.getMinutes())}`
export const cacheText = (until: number, labels: Labels) => labels.until.replace('{at}', timeText(new Date(until)))

export function limitRows(limits: readonly GptLimit[], now: number, labels: Labels, name?: string): { name: string; value: string; level: 'low' | 'near' | 'full' }[] {
  // The use is told only with an answer of the model, so a window that has started over since has no known use.
  const open = limits.filter(({ resetsAt }) => resetsAt === null || resetsAt * 1000 > now)
  return open.map(({ usedPercent, windowDurationMins: minutes, resetsAt, scope }) => {
    const used = Math.round(usedPercent)
    const length = (name === undefined && open.length < 2) || minutes === null ? '' : minutes % DAY === 0 ? ` ${minutes / DAY}${labels.days}` : ` ${Math.round(minutes / 60)}${labels.hours}`
    const at = new Date((resetsAt ?? 0) * 1000)
    const isWithinDay = at.getTime() - now < DAY * 60_000
    const when = isWithinDay ? timeText(at) : at.toLocaleDateString(labels.locale, { month: 'short', day: 'numeric' })
    return {
      name: `${name ?? labels.gptLimit}${length}${scope ? ` ${scope}` : ''}`,
      value: resetsAt === null ? `${used}%` : `${used}% · ${labels.resets.replace('{at}', when)}`,
      level: used >= 100 ? 'full' : used >= NEAR_LIMIT ? 'near' : 'low',
    }
  })
}

export function listedEffort(seen: Seen, id: string, effort: string): boolean {
  const agent = seen.agents.get(id)
  if (agent) agent.effort = effort
  return agent !== undefined
}

export function reported(seen: Seen, id: string, status: Exclude<AgentStatus, 'running'>): void {
  const agent = seen.agents.get(id)
  if (agent) agent.status = status
}

export function listedUsage(seen: Seen, id: string, { tokens, out }: { tokens: number; out: number }): boolean {
  const agent = seen.agents.get(id)
  if (!agent || (agent.tokens === tokens && agent.out === out)) return false
  Object.assign(agent, { tokens, out })
  return true
}

export function measuredStart(seen: Seen, id: string, start: number): void {
  const agent = seen.agents.get(id)
  if (agent) agent.start = start
}

export function calledTool(seen: Seen, id: string, tool: string): boolean {
  const agent = seen.agents.get(id)
  if (agent) agent.calls[tool] = (agent.calls[tool] ?? 0) + 1
  return agent !== undefined
}

// `work`: what its context grew by past its start, its output aside.
export function agentNumbers(agent: Agent) {
  const tools = Object.entries(agent.calls).sort(([a, x], [b, y]) => y - x || a.localeCompare(b))
  const work = agent.start === undefined ? undefined : Math.max(0, agent.tokens - agent.out - agent.start)
  return { tokens: agent.tokens, start: agent.start, work, out: agent.out, calls: tools.reduce((n, [, count]) => n + count, 0), tools }
}

export const agentLine = (agent: Agent): string =>
  [agent.label, agent.type !== 'general-purpose' && agent.type, agent.effort ? `${agent.model} ${agent.effort}` : agent.model].filter(Boolean).join(' · ')

export type Use = { tool: string; input: Record<string, unknown>; tool_use_id?: string; result?: unknown; isError?: true; agentId?: string }
export type Listed = { status: AgentStatus; model?: string; effort?: string; tokens?: number; out?: number }

const stringOf = (value: unknown): string => (typeof value === 'string' ? value : '')

export type Row = { role: string; text: string; toolUses: Use[] }

const TYPED = /<command-name>\/([^<\s]+)<\/command-name>/

// A fresh module (reload, resume) replays the main conversation's typed skills and tool uses through the live hooks' steps; an agent the engine no longer lists ended with its call.
export function replay(seen: Seen, catalog: Catalog, rows: Row[], at: { root: string; plugin: string; listed: Map<string, Listed> }): void {
  for (const row of rows) {
    const typed = row.role === 'user' && skillKey(TYPED.exec(row.text)?.[1] ?? '', at.plugin)
    if (typed && catalog.has(typed)) note(seen, typed, true)
    for (const use of row.toolUses) {
      const { tool, input, agentId } = use
      const keys = tool === 'Skill' ? [skillKey(stringOf(input.skill), at.plugin)] : readKeys(tool, input, at.root)
      for (const key of keys) if (key !== undefined && catalog.has(key)) note(seen, key, true)
      if ((PLAN_TOOLS as readonly string[]).includes(tool)) planned(seen, tool, input, use)
      else if (tool === 'Agent' && agentId !== undefined) {
        const listed = at.listed.get(agentId)
        const type = stringOf(input.subagent_type) || 'general-purpose'
        spawned(seen, { id: agentId, prompt: stringOf(input.prompt), description: stringOf(input.description), type, model: listed?.model ?? stringOf(input.model) })
        if (listed?.effort !== undefined) listedEffort(seen, agentId, listed.effort)
        if (listed?.tokens !== undefined) listedUsage(seen, agentId, { tokens: listed.tokens, out: listed.out ?? 0 })
        const status = listed?.status ?? (use.isError ? 'failed' : 'completed')
        if (status !== 'running') reported(seen, agentId, status)
      }
      const fork = tool === 'Skill' ? (use.result as { agentId?: unknown } | undefined)?.agentId : undefined
      if (typeof fork === 'string') {
        const listed = at.listed.get(fork)
        spawned(seen, { id: fork, prompt: '', description: `/${stringOf(input.skill)}`, type: 'general-purpose', model: listed?.model ?? '' })
        reported(seen, fork, listed && listed.status !== 'running' ? listed.status : 'completed')
      }
    }
  }
  newTurn(seen)
}

const CHECK_OPTIONS = ['3 days', '7 days', '14 days', '30 days', 'off']
const MCP_IDLE_OPTIONS = ['off', '30m', '60m', '2h']
const NEXT_SESSION: readonly SettingKey[] = ['sidebar', 'adaptiveAutocompact', 'skillPruning', 'promptOverlay', 'memory']

const seatText = (seat: SwitchValue): string => [seat.model, seat.effort, seat.autocompact && sizeName(seat.autocompact)].filter(Boolean).join(' ')
// What a pick writes: its part changed, the others as they stand. auto and inherit take nothing beside them.
export function picked(parts: readonly Part[], at: number, choice: string): string {
  if (choice === 'auto' || choice === 'inherit') return choice
  const written = parts.map((part, i) => ({ ...part, value: i === at ? choice : part.value })).filter(({ value, none, under }) => value !== none && (under === undefined || at > 0))
  return written.filter((_, i) => i > 0 || written[1]?.under === undefined).map(({ value }) => value).join(' ')
}
// The desktop app's list closes when its scrollbar is pressed (19.39161), and shows nine options without one: default, these, one the person typed, and typing.
const SIZES = ['100k', '150k', '200k', '300k', '500k', '1M']
const including = (options: readonly string[], value: string) => (options.includes(value) ? options : [...options, value])
const seatsText = (value: SwitchValue | SwitchValue[]): string => (Array.isArray(value) ? value : [value]).map(seatText).join(', ')

function cacheRows(ttl: CacheTtl, labels: Labels): SwitchRow[] {
  const row = (name: string, value: string, isSet: boolean | undefined, line: 'promptCacheTtl' | 'subagentPromptCacheTtl'): SwitchRow => ({
    name,
    value,
    isClaudeCode: true,
    ...(isSet ? {} : { options: [...CACHE_TTLS], edit: { kind: 'cache', line } as const }),
  })
  return [
    row(labels.cacheMain, ttl.main, ttl.isMainSet, 'promptCacheTtl'),
    row(labels.cacheSub, ttl.sub, ttl.isSubSet, 'subagentPromptCacheTtl'),
  ]
}

const daysRow = (name: string, line: keyof KeptDays, text: string): SwitchRow => ({ name, value: text, isClaudeCode: true, edit: { kind: 'retention', line, text } })

export function switchesOf(
  board: Switchboard,
  started: Switchboard = board,
  session?: SessionAutocompact,
  labels: Labels = LABELS.English,
  isDesktopChanged = false,
  agents: readonly string[] = [WORKER],
  uncopied: ReadonlyMap<string, Uncopied> = new Map(),
  ttl?: CacheTtl,
  keptDays?: KeptDays,
  compaction?: Compaction,
  overlay?: OverlayHealth,
  guests: Guests = {},
  suggestions?: Suggestions,
  archives?: boolean,
  updateFailure?: string,
  maskRules = 0,
): SwitchesView {
  const unreadable = (name: string) => {
    const raw = board.unreadable.get(name)
    return raw === undefined ? {} : { unreadable: raw, hint: labels.unreadable }
  }
  const skillPruning = (): SwitchRow => {
    const row = setting('skillPruning', 'skill pruning')
    const count = String(board.skillPruningSessions)
    const isChanged = board.skillPruningSessions !== started.skillPruningSessions
    return {
      ...row,
      extra: { value: count, edit: { kind: 'value', line: 'skill pruning sessions', text: count } },
      ...(isChanged && !row.hint ? { hint: labels.nextSession } : {}),
      ...(board.unreadable.has('skill pruning sessions') && !row.hint ? { hint: labels.unreadable } : {}),
    }
  }
  const sizeList = (value: string): SwitchRow['lists'] => ({ parts: [{ value, options: including([labels.defaultSize, ...SIZES], value) }], isFree: true })
  // A company's models past the newest of each kind show only where one is in use.
  const modelsOf = (company: Company, kept?: string) => currentModels(guests[company]?.models ?? [], [guests[company]?.id, board.guestModel[company], kept])
  const seatLists = ({ model, effort, autocompact }: SwitchValue, models: readonly string[]): SwitchRow['lists'] => {
    const company = guestOf(model)
    const isNamed = model !== 'auto' && model !== 'inherit'
    const size = autocompact ? sizeName(autocompact) : labels.seatSize
    return {
      parts: [
        { value: company ?? model, options: including(models, company ?? model) },
        ...(company ? [{ value: model === company ? labels.seatModel : model, options: including([labels.seatModel, ...modelsOf(company, model)], model === company ? labels.seatModel : model), none: labels.seatModel, under: company }] : []),
        ...(isNamed ? [{ value: effort ?? labels.seatEffort, options: [labels.seatEffort, ...EFFORTS], none: labels.seatEffort }] : []),
        ...(isNamed || autocompact ? [{ value: size, options: including([labels.seatSize, ...SIZES], size), none: labels.seatSize }] : []),
      ],
      isFree: true,
    }
  }
  const skillCheck = (): SwitchRow => {
    const reader = `${board.skillCheckModel} ${board.skillCheckEffort}`
    return {
      ...setting('skillCheck', SKILL_CHECK),
      extra: { value: reader, edit: { kind: 'reader', line: SKILL_CHECK, text: reader } },
      lists: { parts: [{ value: board.skillCheckModel, options: READERS }, { value: board.skillCheckEffort, options: READER_EFFORTS }] },
    }
  }
  const masking = (): SwitchRow => ({ ...setting('secretMasking', 'secret masking'), extra: { value: maskRules ? `${labels.rules}: ${maskRules}` : labels.noRules, opens: true } })
  const memoryCheck = (): SwitchRow => {
    const value = checkDaysName(board.memoryCheckDays)
    return { name: 'memory check', value, lists: { parts: [{ value, options: including(CHECK_OPTIONS, value) }], isFree: true }, edit: { kind: 'value', line: 'memory check', text: value }, ...unreadable('memory check') }
  }
  const overlayRow = (): SwitchRow => ({
    ...setting('promptOverlay', 'system prompt overlay'),
    ...(overlay && started.promptOverlay === 'on'
      ? { extra: { value: overlay === 'refused' ? labels.overlayRefused : labels.overlayWeak, isWarning: true } }
      : {}),
  })
  const setting = (key: SettingKey, name: string): SwitchRow => ({
    name,
    value: board[key],
    options: SETTING_OPTIONS[key],
    edit: { kind: 'option', line: name },
    ...(NEXT_SESSION.includes(key) && board[key] !== started[key] ? { hint: labels.nextSession } : {}),
    ...unreadable(name),
  })
  const thisSession: SwitchRow | undefined = session && {
    name: labels.thisSession,
    value: sizeName(session.size),
    edit: { kind: 'session', line: '', text: sizeName(session.size) },
    lists: sizeList(sizeName(session.size)),
  }
  const nameOf = (size: AutocompactSize) => (size === 'auto' ? labels.defaultSize : sizeName(size))
  const sizeRow = (model: string, size: AutocompactSize): SwitchRow => {
    const isNextSession = session !== undefined && (session.autocompact[model] ?? 'auto') !== size
    return {
      name: model,
      value: nameOf(size),
      isClaudeCode: true,
      edit: { kind: 'autocompact', line: `${model} autocompact`, text: nameOf(size) },
      lists: sizeList(nameOf(size)),
      ...(isNextSession ? { hint: labels.nextSession } : {}),
      ...unreadable(`${model} autocompact`),
    }
  }
  const isSized = (id: string) => board.unreadable.has(`${id} autocompact`) || (board.agentAutocompact.get(id) ?? 'auto') !== 'auto' || (session?.autocompact[id] ?? 'auto') !== 'auto'
  const guestSize = (id: string) => sizeRow(id, board.agentAutocompact.get(id) ?? 'auto')
  const autocompact = [
    ...MODELS.map(model => sizeRow(model, board.autocompact[model] ?? session?.autocompact[model] ?? 'auto')),
    ...COMPANIES.flatMap(company => guests[company]?.models ?? []).filter(isSized).map(guestSize),
  ]
  const unsized = COMPANIES.flatMap(company => modelsOf(company)).filter(id => !isSized(id)).map(guestSize)
  const linkRow = (company: Linked): SwitchRow[] => {
    const now = guests[company]?.link
    if (now === undefined) return []
    const trouble = now.at === 'off' ? now.trouble : now.at === 'on' ? now.note : now.at === 'key' ? now.refused : undefined
    return [{ name: company === 'antigravity' ? labels.geminiPlan : company === 'gemini' ? labels.geminiKey : company, value: '', link: { company, now }, ...(trouble ? { problem: trouble } : {}) }]
  }
  const isOnPlan = guests.antigravity?.link.at === 'on'
  const modelRows = COMPANIES.filter(company => guests[company]?.id || board.guestModel[company] || board.unreadable.has(`${company} model`)).flatMap((company): SwitchRow[] => {
    const line = `${company} model`
    const value = board.guestModel[company] ?? 'auto'
    return [
      {
        name: line,
        value,
        lists: { parts: [{ value, options: including(['auto', ...modelsOf(company)], value) }], isFree: true },
        edit: { kind: 'guest', line, text: value },
        ...(value === 'auto' && guests[company]?.id ? { hint: `(${guests[company].id})` } : {}),
        ...unreadable(line),
      },
    ]
  })
  const drawing = COMPANIES.flatMap(company => guests[company]?.images ?? [])
  const image = board.imageModel ?? 'auto'
  const imageRow: SwitchRow[] =
    drawing.length > 0 || board.imageModel || board.unreadable.has('image model')
      ? [{ name: 'image model', value: image, lists: { parts: [{ value: image, options: including(['auto', 'off', ...drawing], image) }] }, edit: { kind: 'image', line: 'image model', text: image }, ...unreadable('image model') }]
      : []
  // A type with no file (built-in or a typo) has no copy, so its size never applies.
  const lined = [...board.agentAutocompact.keys(), ...[...board.unreadable.keys()].filter(isAgentAutocompactLine).map(line => line.slice(0, -' autocompact'.length))]
  // A guest model's size has its row with the models.
  const types = [...agents, ...lined.filter(type => !guestOf(type) && !agents.some(agent => agent.toLowerCase() === type))]
  const subagent = [...new Set(types)].map((type): SwitchRow => {
    const line = `${type} autocompact`
    const size = board.agentAutocompact.get(type.toLowerCase())
    const value = size === undefined ? labels.defaultSize : sizeName(size)
    const why = uncopied.get(type)
    const problem = !agents.some(agent => agent.toLowerCase() === type.toLowerCase())
      ? labels.noAgentFile
      : why && ('sameName' in why ? labels.sameName : 'refused' in why ? `${labels.refused} ${why.refused}` : `${labels.notCopied} ${why.unreadable.join(', ')}`)
    return {
      name: type,
      value,
      edit: { kind: 'subagent', line, text: value },
      lists: sizeList(value),
      ...unreadable(line.toLowerCase()),
      ...(problem ? { problem } : {}),
    }
  })
  const seat = (name: string, line: string): SwitchRow => {
    const written = board.models.get(line)
    const value = written ? seatsText(written) : 'auto'
    // A pick would drop a panel's other seats, and a shell `claude` has nothing to inherit.
    const choices = ['auto', ...(line === CLAUDE_CALLS ? [] : ['inherit']), ...MODELS, ...COMPANIES.filter(company => guests[company]?.models?.length || (company === 'gemini' && isOnPlan))]
    return { name, value, ...(!Array.isArray(written) && { lists: seatLists(written ?? { model: 'auto' }, choices) }), edit: { kind: 'seat', line, text: board.unreadable.get(line) ?? value }, ...unreadable(line) }
  }
  const models: SwitchRow[] = [
    seat(labels.noSwitch, 'default'),
    ...[...board.models.keys()].filter(name => name !== 'default' && name !== CLAUDE_CALLS).map(name => seat(name, name)),
  ]
  const onOff = (name: string, line: 'autoCompactEnabled' | 'idleCompaction', isOn: boolean): SwitchRow => ({
    name,
    isClaudeCode: true,
    value: isOn ? 'on' : 'off',
    options: ['on', 'off'],
    edit: { kind: 'compaction', line },
  })
  const why = compaction && idleBlock(compaction, ttl?.main ?? '1h', labels)
  const minText = compaction && sizeName(compaction.minTokens)
  // One size for Claude Code's idle compaction and empstack's, on both rows: whichever is on goes by it.
  const idleSize = (line: string): Pick<SwitchRow, 'extra' | 'lists'> => {
    if (!compaction || !minText) return {}
    if (compaction.isMinFromShell) return { extra: { value: minText } }
    return { extra: { value: minText, edit: { kind: 'idleMin', line, text: minText } }, lists: sizeList(minText) }
  }
  const compactionRows: SwitchRow[] =
    compaction && minText
      ? [
          onOff('auto-compact', 'autoCompactEnabled', compaction.isAutoOn),
          {
            ...onOff(labels.idleName, 'idleCompaction', compaction.isIdleOn),
            ...idleSize('CLAUDE_CODE_IDLE_COMPACT_MIN_TOKENS'),
            ...(why ? { hint: `(${labels.inactive}: ${why})` } : {}),
          },
        ]
      : []
  // No line reads as untouched: empstack leaves the desktop app's config alone.
  const mcpIdle = board.mcpIdle ?? labels.untouched
  const desktop: SwitchRow[] = [
    {
      name: 'mcp idle',
      value: mcpIdle,
      options: [labels.untouched, ...MCP_IDLE_OPTIONS, ...(MCP_IDLE_OPTIONS.includes(mcpIdle) || mcpIdle === labels.untouched ? [] : [mcpIdle])],
      edit: { kind: 'option', line: 'mcp idle' },
      ...(isDesktopChanged ? { hint: labels.restartDesktop } : {}),
      ...unreadable('mcp idle'),
    },
    ...(board.mcpIdle !== undefined && board.mcpIdleKeep.length > 0 ? [{ name: 'mcp idle keep', value: board.mcpIdleKeep.join(', ') }] : []),
    { ...setting('cliUpdate', 'cli update'), ...(updateFailure === undefined ? {} : { problem: `${labels.updateFailed}: ${updateFailure}` }) },
  ]
  return {
    sidebar: [setting('sidebar', 'sidebar'), setting('sidebarLanguage', 'sidebar language')],
    delegation: [setting('mode', 'mode'), setting('approval', 'subagent approval'), setting('nestedSubagents', 'nested subagents')],
    sessions: [setting('nestedSessionStarts', 'nested sessions start sessions'), setting('sessionStartsAnyTurn', 'sessions start on any turn')],
    autonomous: [setting('autonomousScope', 'autonomous scope')],
    checks: [setting('proseCheck', 'prose check'), setting('serialReads', 'serial reads'), setting('fileCollisions', 'file collisions'), setting('bugReview', 'bug review'), skillCheck(), masking(), skillPruning(), setting('toolOutputFold', 'tool output fold'), overlayRow(), setting('memory', 'memory'), ...(board.memory === 'on' ? [memoryCheck()] : [])],
    guests: [...linkRow('gpt'), ...linkRow('antigravity'), ...linkRow('gemini'), ...modelRows, ...imageRow, ...(modelRows.length > 0 || isOnPlan ? [setting('claudeFallback', 'claude fallback')] : [])],
    compaction: compactionRows,
    adaptive: setting('adaptiveAutocompact', 'adaptive autocompact'),
    adaptiveIdle: { ...setting('adaptiveIdle', 'adaptive idle compaction'), ...idleSize('adaptive idle compaction size') },
    thisSession,
    autocompact,
    unsized,
    cache: ttl ? cacheRows(ttl, labels) : [],
    transcripts: keptDays === undefined ? [] : [daysRow(labels.keptDays, 'cleanupPeriodDays', String(keptDays.cleanupPeriodDays)), daysRow(labels.keptAppDays, 'desktopSessionCleanupPeriodDays', String(keptDays.desktopSessionCleanupPeriodDays || labels.noLimit))],
    suggestions: suggestions
      ? [
          {
            name: labels.suggestions,
            value: suggestions.isOn ? 'on' : 'off',
            isClaudeCode: true,
            ...(suggestions.isEnvSet ? {} : { options: ['on', 'off'], edit: { kind: 'suggestions', line: 'promptSuggestionEnabled' } as const }),
          },
        ]
      : [],
    subagent,
    modelsNote: [labels.modelsAuto, labels.modelsInherit, labels.modelsCustom],
    claudeCalls: [seat(CLAUDE_CALLS, CLAUDE_CALLS)],
    claudeCallsNote: [labels.modelsAuto, labels.modelsCustom],
    models,
    desktop: [...desktop, ...(archives === undefined ? [] : [{ name: labels.archives, value: archives ? 'on' : 'off', options: ['on', 'off'], edit: { kind: 'archive', line: 'auto_archive_on_pr_close' } as const }])],
  }
}

export function viewOf(
  catalog: Catalog,
  seen: Seen,
  board: Switchboard = parseSwitches(''),
  started: Switchboard = board,
  session?: SessionAutocompact,
  labels: Labels = LABELS.English,
  isDesktopChanged = false,
  agentTypes: readonly string[] = [WORKER],
  uncopied: ReadonlyMap<string, Uncopied> = new Map(),
  ttl?: CacheTtl,
  keptDays?: KeptDays,
  compaction?: Compaction,
  overlay?: OverlayHealth,
  guests?: Guests,
  suggestions?: Suggestions,
  archives?: boolean,
  updateFailure?: string,
  maskRules?: number,
): View {
  const entries = (keys: Iterable<string>) => [...keys].flatMap(key => catalog.get(key) ?? [])
  const mark = (key: string): Mark => (seen.turn.has(key) ? 'active' : seen.session.has(key) ? 'used' : 'idle')
  const stage = catalog.get(seen.flow.at(-1) ?? '')
  const runningFirst = <T extends { status: AgentStatus }>(items: Iterable<T>) => [...items].reverse().sort((a, b) => Number(b.status === 'running') - Number(a.status === 'running'))
  const { agents } = nested(runningFirst(seen.agents.values()))
  const plan = planSteps(seen)
  const steps: StepView[] =
    plan.length > 0
      ? plan.map(step => ({ ...step, agents: agents.filter(agent => agent.step === step.text) }))
      : (stage?.outline?.steps ?? []).map(text => ({ text, status: undefined, agents: [] }))
  const placed = new Set(steps.flatMap(step => step.agents))
  const runs = runningFirst(seen.runs.values())
  const jobs = runningFirst(seen.jobs.values())
  const all = [...catalog.values()]
  return {
    stage,
    steps,
    next: (stage?.outline?.next ?? []).flatMap(name => nextEntry(catalog, name) ?? []),
    flow: entries(seen.flow),
    active: entries(seen.turn),
    agents: agents.filter(agent => !placed.has(agent)),
    runs,
    jobs,
    agentTally: tally(agents, seen.gone.agents),
    runTally: tally(runs, seen.gone.runs),
    jobTally: tally(jobs, seen.gone.jobs),
    groups: GROUPS.map(group => ({
      group,
      entries: all.filter(entry => entry.group === group).map(entry => ({ entry, mark: mark(entry.key) })),
    })).filter(g => g.entries.length > 0),
    switches: switchesOf(board, started, session, labels, isDesktopChanged, agentTypes, uncopied, ttl, keptDays, compaction, overlay, guests, suggestions, archives, updateFailure, maskRules),
  }
}

export type Labels = Record<
  | Group
  | 'jobs' | 'jobMonitor' | 'jobWorkflow' | 'jobSession'
  | 'noStage' | 'turn' | 'flow' | 'steps' | 'agents' | 'running' | 'agentStart' | 'agentWork' | 'agentOut' | 'agentTools' | 'agentCalls' | 'earlier' | 'all' | 'none' | 'overlayRefused' | 'rules' | 'noRules' | 'overlayWeak' | 'opened'
  | 'switches' | 'modelsAuto' | 'modelsInherit' | 'modelsCustom' | 'callsName' | 'claudeCodeLegend' | 'nextSession' | 'thisSession' | 'delegationName' | 'sessionsName' | 'autonomousName' | 'checksName' | 'guestsName' | 'autocompactName' | 'builtinSizes' | 'agentSizes' | 'modelsName'
  | 'noSwitch' | 'model' | 'unreadable' | 'notCopied' | 'refused' | 'noAgentFile' | 'sameName' | 'desktopName' | 'untouched' | 'restartDesktop' | 'updateFailed'
  | 'cacheName' | 'cacheMain' | 'cacheSub' | 'badCache' | 'transcriptsName' | 'keptDays' | 'keptAppDays' | 'noLimit' | 'badDays' | 'badAppDays' | 'inputName' | 'suggestions' | 'archives'
  | 'idleName' | 'inactive' | 'autoCompactOff' | 'mainCacheNot1h' | 'set' | 'notSaved' | 'badSize' | 'badCount' | 'badCheckDays' | 'badAutocompact' | 'badSeat' | 'badGuest' | 'defaultSize' | 'otherModels' | 'seatModel' | 'seatEffort' | 'seatSize' | 'typeIt'
  | 'connected' | 'connect' | 'connectInstall' | 'disconnect' | 'cancel' | 'starting' | 'installing' | 'checking' | 'browser' | 'browserFar' | 'key' | 'keyFar' | 'openPage' | 'enterCode' | 'copy' | 'copied' | 'notCopiedText' | 'notFilled' | 'pasteKey'
  | 'tabNow' | 'tabTotals' | 'last7' | 'last30' | 'allTime' | 'reload' | 'asOf' | 'counting' | 'countingFirst' | 'totalsFailed' | 'atListPrice' | 'calls' | 'daily' | 'highest' | 'cacheHit' | 'cacheSaved' | 'cacheBroken' | 'times' | 'byWho' | 'byModel' | 'byProject' | 'runs' | 'tempFolders' | 'noPrice' | 'restOf'
  | 'tabMemory' | 'memoryUsed' | 'memoryRules' | 'memoryProject' | 'memoryPerson' | 'memoryOthers' | 'memoryProjects' | 'memoryOff' | 'memoryWhole' | 'memoryReading' | 'memoryFailed' | 'memoryFull' | 'memoryGone' | 'memoryDeleted' | 'memoryUnpicked' | 'memoryMoved' | 'memoryLastCheck' | 'memoryNextCheck' | 'memoryNoCheck' | 'memoryNever' | 'memoryNextStart' | 'memoryComparing' | 'memoryCheckNow' | 'memorySearching' | 'memoryCompares' | 'noTopic' | 'memoryTokens'
  | 'geminiPlan' | 'geminiKey'
  | 'gptLimit' | 'geminiLimit' | 'geminiAsks' | 'geminiStarts' | 'stepAllow' | 'stepDeny' | 'connectInstallAgy' | 'installingAgy' | 'claudeLimit' | 'cacheHeld' | 'until' | 'days' | 'hours' | 'resets' | 'locale'
  | 'context' | 'parts' | 'hidden' | 'unit' | 'wholeServer' | 'expandAll' | 'foldAll' | 'detailOn' | 'detailOff'
  | 'loaded' | 'listed' | 'waiting' | 'messages' | 'systemPrompt' | 'mcpInstructions'
  | 'skills' | 'plugins' | 'mcp' | 'agentTypes' | 'system' | 'memory' | 'systemTools' | 'systemToolsDeferred' | 'other',
  string
>

export const LABELS: Record<'English' | 'Korean', Labels> = {
  English: {
    noStage: 'No playbook yet', turn: 'This turn', flow: 'Flow', steps: 'Steps', agents: 'Subagents', running: 'running',
    jobs: 'Background', jobMonitor: 'monitor', jobWorkflow: 'workflow', jobSession: 'session',
    agentStart: 'start', agentWork: 'read', agentOut: 'wrote', agentTools: 'tools', agentCalls: 'tool calls', earlier: 'earlier',
    all: 'All playbooks and skills', none: 'none yet', rules: 'rules', noRules: 'no rules', overlayRefused: 'stopped: request refused', overlayWeak: 'barely applies here', opened: 'empstack sidebar opened.',
    model: 'Model', switches: 'Switches', modelsAuto: 'auto: the AI picks per call', modelsInherit: "inherit: the caller's model and effort", modelsCustom: 'custom: what you write, such as haiku low', callsName: 'non-interactive mode (claude -p)', claudeCodeLegend: "Claude Code's own settings (settings.json)", nextSession: '(next session)',
    thisSession: 'this session',
    delegationName: 'subagent delegation', sessionsName: 'nested sessions', autonomousName: 'autonomous runs', checksName: 'empstack specials', guestsName: 'GPT and Gemini', autocompactName: 'autocompact', builtinSizes: 'sessions · built-in subagents', agentSizes: 'by subagent type', modelsName: 'model · effort',
    noSwitch: 'no switch', unreadable: '(unreadable)', notCopied: 'size not applied, unreadable:', refused: 'size not applied, refused:', noAgentFile: 'size not applied, no agent file', sameName: 'sizes empstack:worker, not your own agent named worker',
    cacheName: 'prompt cache', cacheMain: 'sessions', cacheSub: 'subagents', badCache: '5m or 1h',
    transcriptsName: 'transcripts', keptDays: 'days kept', keptAppDays: 'days kept, desktop app', noLimit: 'no limit', badAppDays: 'a whole number of days, or 0 for no limit', badDays: 'a whole number of days from 1 to 9007199254740991',
    inputName: 'prompt input', suggestions: 'prompt suggestions', archives: 'archive on PR close',
    idleName: 'idle compaction', inactive: 'inactive', autoCompactOff: 'auto-compact off', mainCacheNot1h: 'session cache not 1h',
    desktopName: 'Claude desktop app', untouched: 'untouched', restartDesktop: '(restart the desktop app)', updateFailed: 'claude update failed',
    set: 'set', notSaved: 'not saved:', badSize: 'a size of 100k or more, or default', badCount: 'a whole number from 1 to 200', badCheckDays: 'days from 1 to 999, or off', badAutocompact: 'a size of 100k or more, or default', defaultSize: 'default',
    connected: 'connected', connect: 'Connect', connectInstall: 'Install Codex and connect', disconnect: 'disconnect', cancel: 'cancel', starting: 'connecting…', installing: 'installing Codex…', checking: 'checking the key…', browser: 'sign in on the page that opened', browserFar: 'open the page and enter the code', key: 'copy a key on the page that opened', keyFar: 'make a key and paste it', openPage: 'open the page', enterCode: 'code', copy: 'copy', copied: 'Code copied.', notCopiedText: 'The code could not be copied.', notFilled: 'The prompt box took no text.', pasteKey: 'or paste the key here',
    badSeat: 'auto, inherit, or a model with an effort and a size (opus high 150k); a list for a panel', badGuest: 'one of the models listed, or auto', otherModels: 'other models', seatModel: 'default model', seatEffort: 'default effort', seatSize: 'default size', typeIt: 'type a value…',
    Wayfind: 'Wayfind', Decide: 'Decide', Decompose: 'Decompose', Build: 'Build', Ship: 'Ship', 'Any stage': 'Any stage',
    Skills: 'Skills', Principles: 'Principles', TokenEconomizer: 'TokenEconomizer',
    tabNow: 'Now', tabTotals: 'Totals', last7: '7 days', last30: '30 days', allTime: 'all', reload: 'refresh', asOf: 'as of {at}', counting: 'updating…', countingFirst: 'Reading every transcript once. This can take a minute.', totalsFailed: 'could not add up:',
    atListPrice: 'at API list prices', calls: 'calls', daily: 'By day', highest: 'highest', cacheHit: 'Cache hits', cacheSaved: 'saved by the cache', cacheBroken: 'cache rebuilt', times: '', byWho: 'By who ran', byModel: 'By model', byProject: 'By project', runs: 'claude -p', tempFolders: 'temp folders', noPrice: 'no price known', restOf: '{n} more',
    tabMemory: 'Memory', memoryUsed: 'Used this session', memoryRules: 'Rules always given', memoryProject: 'This project', memoryPerson: 'Every project (person)', memoryOthers: 'Other projects', memoryProjects: '{n} projects · {m}', memoryOff: 'The memory is off, so no session gets these. `memory: on` turns it on from the next session.', memoryWhole: 'Small enough that every session gets all of it at its start.', memoryReading: 'reading…', memoryFailed: 'could not read the memory:', memoryFull: 'Fold another list to see more.', memoryGone: 'That fact is gone. The list is read again.', memoryDeleted: 'empstack deleted {n} facts that no work needs from its memory: {names}. Their text is in {folder}.', memoryMoved: 'empstack goes on with the memory this project had at {path}.', memoryUnpicked: 'empstack cannot pick the facts your messages need ({why}). Claude looks in the memory itself meanwhile.', memoryLastCheck: 'Last check {at}', memoryNextCheck: 'next from {at}', memoryNoCheck: 'no next one (`memory check: off`)', memoryNever: 'Not checked yet', memoryNextStart: 'next in a new session, if anything changed', memoryComparing: 'comparing it with the repository…', memoryCheckNow: 'check now', memorySearching: 'looking for facts nobody needs…', memoryCompares: 'It is compared with the repository from your next message on.', noTopic: '(no topic)', memoryTokens: '~{n} / {limit} tokens',
    geminiPlan: 'gemini (subscription)', geminiKey: 'gemini (API key)',
    gptLimit: 'GPT limit', geminiLimit: 'Gemini limit', geminiAsks: 'Gemini wants to do this. Allow it?\n{step}', geminiStarts: 'These files of the repository name programs that Gemini\'s CLI runs without asking. Start it here?\n{step}', stepAllow: 'Allow', stepDeny: 'Deny', connectInstallAgy: 'Install Antigravity CLI and connect', installingAgy: 'installing Antigravity CLI…', claudeLimit: 'Claude limit', cacheHeld: 'Prompt cache', until: 'until {at}', days: 'd', hours: 'h', resets: 'resets {at}', locale: 'en-US',
    context: 'Context', parts: 'Breakdown', hidden: 'Hidden', unit: '', wholeServer: 'all',
    expandAll: 'Expand all', foldAll: 'Fold all', detailOn: 'Detail on', detailOff: 'Detail off',
    loaded: 'Loaded', listed: 'Listed', waiting: 'Deferred', messages: 'Messages', systemPrompt: 'System prompt', mcpInstructions: 'MCP server instructions',
    skills: 'Skills', plugins: 'Plugins', mcp: 'MCP', agentTypes: 'Agents', system: 'System', memory: 'Memory', systemTools: 'System tools', systemToolsDeferred: 'System tools (deferred)', other: 'Other',
  },
  Korean: {
    noStage: '아직 playbook 없음', turn: '이번 턴', flow: '흐름', steps: '단계', agents: '서브에이전트', running: '실행 중',
    jobs: '백그라운드', jobMonitor: '감시', jobWorkflow: 'workflow', jobSession: '중첩 세션',
    agentStart: '시작', agentWork: '읽음', agentOut: '씀', agentTools: '도구', agentCalls: '도구 내역', earlier: '이전',
    all: '전체 목록', none: '아직 없음', rules: '규칙', noRules: '규칙 없음', overlayRefused: '멈춤(요청 거부됨)', overlayWeak: '여기선 거의 안 먹힘', opened: 'empstack 사이드바를 열었음.',
    model: '모델', switches: '스위치', modelsAuto: 'auto: 호출마다 AI가 고름', modelsInherit: 'inherit: 띄운 쪽과 같은 모델·추론 강도', modelsCustom: 'custom: 직접 적은 값 (예: haiku low)', callsName: '비대화형 모드 (claude -p)', claudeCodeLegend: 'Claude Code 자체 설정 (settings.json)', nextSession: '(다음 세션)',
    thisSession: '이 세션',
    delegationName: '서브에이전트 위임', sessionsName: '중첩 세션', autonomousName: '무인 실행', checksName: 'empstack specials', guestsName: 'GPT · Gemini', autocompactName: 'autocompact', builtinSizes: '세션 · 기본 서브에이전트', agentSizes: '서브에이전트 종류별', modelsName: '모델 · 추론 강도',
    noSwitch: '스위치 없음', unreadable: '(읽을 수 없음)', notCopied: '크기 적용 안 됨, 읽을 수 없음:', refused: '크기 적용 안 됨, 거부됨:', noAgentFile: '크기 적용 안 됨, 에이전트 파일 없음', sameName: 'empstack:worker에 적용, 같은 이름의 내 에이전트에는 적용 안 됨',
    cacheName: '프롬프트 캐시', cacheMain: '세션', cacheSub: '서브에이전트', badCache: '5m 또는 1h',
    transcriptsName: '대화 기록', keptDays: '보관 일수', keptAppDays: '보관 일수, 데스크톱 앱', noLimit: '기한 없음', badAppDays: '정수(일) 또는 기한 없음을 뜻하는 0', badDays: '1부터 9007199254740991 사이의 정수(일)',
    inputName: '입력창', suggestions: '프롬프트 제안', archives: 'PR이 끝나면 세션 보관',
    idleName: '유휴 압축', inactive: '비활성', autoCompactOff: 'auto-compact 꺼짐', mainCacheNot1h: '세션 캐시 1h 아님',
    desktopName: 'Claude 데스크톱 앱', untouched: '손대지 않음', restartDesktop: '(데스크톱 앱 재시작 필요)', updateFailed: 'claude update 실패',
    set: '적용', notSaved: '저장 안 함:', badSize: '100k 이상의 크기나 기본값', badCount: '1에서 200 사이의 정수', badCheckDays: '1에서 999 사이의 일수나 off', badAutocompact: '100k 이상의 크기나 기본값', defaultSize: '기본값',
    connected: '연결됨', connect: '연결', connectInstall: 'Codex 설치하고 연결', disconnect: '연결 해제', cancel: '취소', starting: '연결하는 중…', installing: 'Codex 설치 중…', checking: '키 확인 중…', browser: '열린 페이지에서 로그인', browserFar: '페이지를 열어 코드 입력', key: '열린 페이지에서 키를 복사하면 연결됨', keyFar: '키를 만들어 붙여넣기', openPage: '페이지 열기', enterCode: '코드', copy: '복사', copied: '코드를 복사했음', notCopiedText: '코드를 복사하지 못함', notFilled: '입력창에 넣지 못함', pasteKey: '키를 여기 붙여넣어도 됨',
    badSeat: 'auto, inherit, 또는 모델과 추론 강도와 크기(opus high 150k). 패널은 쉼표로 나열', badGuest: '아래 목록의 모델이나 auto', otherModels: '다른 모델', seatModel: '기본 모델', seatEffort: '기본 강도', seatSize: '기본 크기', typeIt: '직접 입력…',
    Wayfind: '지도', Decide: '결정', Decompose: '분해', Build: '구현', Ship: '출하', 'Any stage': '공통',
    Skills: '스킬', Principles: '원칙', TokenEconomizer: 'TokenEconomizer',
    tabNow: '현재', tabTotals: '전체 통계', last7: '7일', last30: '30일', allTime: '전체', reload: '새로고침', asOf: '{at} 기준', counting: '갱신 중…', countingFirst: '처음 한 번은 기록을 모두 읽음. 1분쯤 걸릴 수 있음', totalsFailed: '집계 실패:',
    atListPrice: 'API 정가 환산', calls: '호출', daily: '날짜별', highest: '최고', cacheHit: '캐시 적중', cacheSaved: '캐시로 아낀 금액', cacheBroken: '캐시를 다시 씀', times: '번', byWho: '누가 썼나', byModel: '모델별', byProject: '프로젝트별', runs: 'claude -p', tempFolders: '임시 폴더', noPrice: '가격 모름', restOf: '그 밖 {n}개',
    tabMemory: '메모리', memoryUsed: '이번 세션에 꺼내 쓴 사실', memoryRules: '항상 들어가는 규칙', memoryProject: '이 프로젝트', memoryPerson: '공통 (person)', memoryOthers: '다른 프로젝트', memoryProjects: '{n}곳 · {m}개', memoryOff: '메모리가 꺼져 있어 세션에 들어가지 않음. `memory: on`이면 다음 세션부터 들어감', memoryWhole: '아직 작아서 세션 시작 때 전부 들어감', memoryReading: '읽는 중…', memoryFailed: '메모리를 읽지 못함:', memoryFull: '다른 목록을 접으면 더 보임', memoryGone: '지워진 사실임. 목록을 다시 읽음', memoryDeleted: 'empstack이 메모리에서 필요 없는 사실 {n}개를 지움: {names}. 이전 글은 {folder}에 있음', memoryMoved: '이 프로젝트가 {path}에 있을 때의 메모리를 empstack이 이어서 씀', memoryUnpicked: 'empstack이 메시지에 맞는 사실을 고르지 못하고 있음 ({why}). 그동안 Claude가 메모리를 직접 찾아봄', memoryLastCheck: '마지막 점검 {at}', memoryNextCheck: '다음 {at}부터', memoryNoCheck: '다음 점검 없음 (`memory check: off`)', memoryNever: '아직 점검한 적 없음', memoryNextStart: '바뀐 것이 있으면 다음 세션에서 점검', memoryComparing: '저장소와 대조하는 중…', memoryCheckNow: '지금 점검', memorySearching: '필요 없는 사실 찾는 중…', memoryCompares: '저장소와 맞는지는 다음 메시지부터 대조함', noTopic: '(주제 없음)', memoryTokens: '약 {n} / {limit} 토큰',
    geminiPlan: 'gemini (구독)', geminiKey: 'gemini (API 키)',
    gptLimit: 'GPT 한도', geminiLimit: 'Gemini 한도', geminiAsks: 'Gemini가 이 작업을 하려 함. 허용할까?\n{step}', geminiStarts: '저장소의 이 파일들에 적힌 프로그램을 Gemini의 CLI가 묻지 않고 실행함. 여기서 시작할까?\n{step}', stepAllow: '허용', stepDeny: '거부', connectInstallAgy: 'Antigravity CLI 설치하고 연결', installingAgy: 'Antigravity CLI 설치 중…', claudeLimit: 'Claude 한도', cacheHeld: '프롬프트 캐시', until: '{at}까지', days: '일', hours: '시간', resets: '{at} 초기화', locale: 'ko-KR',
    context: '컨텍스트', parts: '구성', hidden: '숨김', unit: '개', wholeServer: '전체',
    expandAll: '펼침', foldAll: '접음', detailOn: '상세 켬', detailOff: '상세 끔',
    loaded: '로드됨', listed: '목록만', waiting: '지연 로드', messages: '메시지', systemPrompt: '시스템 프롬프트', mcpInstructions: 'MCP 서버 지침',
    skills: '스킬', plugins: '플러그인', mcp: 'MCP', agentTypes: '에이전트', system: '시스템', memory: '메모리', systemTools: '시스템 도구', systemToolsDeferred: '시스템 도구 (지연)', other: '기타',
  },
}

// `chosen` is the `sidebar language` switch, `spoken` Claude Code's own language setting, which takes any words, and `reply` the text of the reply check's language.json.
export function labelsFor(chosen: Switchboard['sidebarLanguage'], spoken: unknown, reply: string | undefined): Labels {
  const isKorean =
    chosen !== 'auto' ? chosen === 'korean' : typeof spoken === 'string' && spoken.trim() ? /korean|한국|^ko(?:[-_]|$)/i.test(spoken.trim()) : languageOf(reply)?.name === 'Korean'
  return isKorean ? LABELS.Korean : LABELS.English
}
