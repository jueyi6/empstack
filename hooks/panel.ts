// What the empstack pane shows: the workflow the session is in (its stage, the
// steps of its task list or else of its playbook, each subagent under the step
// it started in, the playbooks it has moved through and what comes next), what
// this turn opened, and every playbook and skill the plugin ships, in groups.
// No Node and no engine calls, so hooks/module.tsx draws it and node tests check it.
import { findLanguage } from './lib/language-names.mjs'
import { PLAN_TOOLS, emptyPlan, planItems, planStep } from './lib/plan.mjs'
import type { Plan } from './lib/plan.mjs'
import { NEXT, STAGES, nextLine, slug, stageTitles } from './lib/stages.mjs'
import { switchLine } from './lib/switch-line.mjs'

const GROUPS = [...STAGES, 'Skills', 'Principles', 'TokenEconomizer'] as const
export type Group = (typeof GROUPS)[number]

// A playbook's first numbered list cut to the leads, and the names its Next line gives.
export type Outline = { steps: string[]; next: string[] }
// key is `playbook/<file name>`, `skill/<folder>`, or `stage/<stage>` for a stage
// a Next line names. A playbook's name is its title, and its outline is there
// once its file is read.
export type Entry = { key: string; name: string; group: Group; outline?: Outline }
export type Catalog = Map<string, Entry>

export type AgentStatus = 'running' | 'completed' | 'failed' | 'stopped'
// `label` is the switch the brief names on its `Switch:` line, else the description.
// `effort` comes later, from the engine's agent list. `step` is the task-list
// step in progress when it started.
export type Agent = {
  id: string
  label: string
  type: string
  model: string
  effort: string | undefined
  status: AgentStatus
  step: string | undefined
}
// What a spawn tells: `model` is the id it resolved to.
export type Spawn = { id: string; prompt: string; description: string; type: string; model: string }

export type StepStatus = 'pending' | 'in_progress' | 'completed'
export type Step = { text: string; status: StepStatus }

// `flow` is the playbooks the main session moved through, oldest first; the
// last is the stage it is at. `plan` is its task list. `agents` keeps spawn order.
export type Seen = { session: Set<string>; turn: Set<string>; flow: string[]; plan: Plan; agents: Map<string, Agent> }

export type Mark = 'active' | 'used' | 'idle'
// `status` is undefined for a playbook step, which no task list tracks.
export type StepView = { text: string; status: StepStatus | undefined; agents: Agent[] }
export type View = {
  stage: Entry | undefined
  steps: StepView[]
  next: Entry[]
  flow: Entry[]
  active: Entry[]
  // The subagents under no step shown.
  agents: Agent[]
  groups: { group: Group; entries: { entry: Entry; mark: Mark }[] }[]
}

// Where the playbooks are, under the plugin root.
export const PLAYBOOKS = 'skills/empstack/playbooks'

const MAX_AGENTS = 20
const MAX_FLOW = 6
const MAX_STEP = 80

const skillGroup = (folder: string): Group =>
  folder.startsWith('principle-') ? 'Principles' : folder.startsWith('te-') ? 'TokenEconomizer' : 'Skills'

const plain = (text: string): string => text.replace(/\[([^\]]*)\]\([^)]*\)/g, '$1').replace(/[*`]/g, '').trim()

// A step's bold lead, else its first sentence, without its closing stop.
function stepLead(step: string): string {
  const lead = plain(/^\*\*(.+?)\*\*/.exec(step)?.[1] ?? step.split(/(?<=[.:])\s/)[0] ?? step).replace(/[.:]$/, '')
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

// `entry` is the entry skill's text, `skills` the folder names under skills/,
// `playbooks` each playbook's text by file name.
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

// A Next line names a stage, a playbook by its title, or a skill.
function nextEntry(catalog: Catalog, name: string): Entry | undefined {
  const stage = STAGES.find(s => s === name)
  if (stage) return { key: `stage/${stage}`, name: stage, group: stage }
  return catalog.get(`playbook/${slug(name)}`) ?? catalog.get(`skill/${slug(name)}`)
}

// One spelling per file: forward slashes, Git Bash's /c/ as c:/, no . or ..
// segments, and one case, since Windows paths ignore it.
const canonical = (path: string): string => {
  const parts: string[] = []
  for (const part of path.replace(/\\/g, '/').replace(/^\/([a-z])\//i, '$1:/').toLowerCase().split('/')) {
    if (part === '..') parts.pop()
    else if (part !== '.') parts.push(part)
  }
  return parts.join('/')
}

// The key a Read of `path` loads, when it is a skill or a playbook under `root`.
export function readKey(path: string, root: string): string | undefined {
  const base = canonical(root).replace(/\/$/, '')
  const file = canonical(path)
  const playbook = file.startsWith(`${base}/${PLAYBOOKS}/`) && /^([^/]+)\.md$/.exec(file.slice(base.length + PLAYBOOKS.length + 2))
  if (playbook) return `playbook/${playbook[1]}`
  const skill = file.startsWith(`${base}/skills/`) && /^([^/]+)\/skill\.md$/.exec(file.slice(base.length + '/skills/'.length))
  return skill ? `skill/${skill[1]}` : undefined
}

// The key of a skill the Skill tool or a slash command ran, when it is `plugin`'s.
export const skillKey = (skill: string, plugin: string): string | undefined =>
  skill.startsWith(`${plugin}:`) ? `skill/${skill.slice(plugin.length + 1)}` : undefined

export const unseen = (): Seen => ({ session: new Set(), turn: new Set(), flow: [], plan: emptyPlan(), agents: new Map() })

// A subagent's read counts as opened, but only the main session moves the stage
// and the flow. True when the pane has something new to show.
export function note(seen: Seen, key: string, isMain: boolean): boolean {
  const isNew = !seen.turn.has(key)
  seen.session.add(key)
  seen.turn.add(key)
  if (!isMain || !key.startsWith('playbook/') || seen.flow.at(-1) === key) return isNew
  seen.flow = [...seen.flow, key].slice(-MAX_FLOW)
  return true
}

// True when something was active.
export function newTurn(seen: Seen): boolean {
  const had = seen.turn.size > 0
  seen.turn.clear()
  return had
}

// Applies a call to one of PLAN_TOOLS (lib/plan.mjs) to the main session's task
// list. A TaskCreate's id is in its result.
export function planned(seen: Seen, tool: string, input: unknown, result?: unknown): void {
  const task = tool === 'TaskUpdate' ? seen.plan.tasks.get(String((input as { taskId?: unknown } | undefined)?.taskId)) : undefined
  const before = task?.content
  planStep(seen.plan, tool, input, (result as { result?: { task?: { id?: unknown } } } | undefined)?.result?.task?.id)
  // A renamed task keeps the subagents that started under it.
  if (task && typeof task.content === 'string' && task.content !== before)
    for (const agent of seen.agents.values()) if (agent.step === before) agent.step = task.content
}

const STEP_STATUSES: readonly unknown[] = ['pending', 'in_progress', 'completed']

// The task list's steps that have a text and an open or done status.
const planSteps = (seen: Seen): Step[] =>
  planItems(seen.plan).flatMap(({ content, status }) =>
    typeof content === 'string' && STEP_STATUSES.includes(status) ? [{ text: content, status: status as StepStatus }] : [],
  )

export function spawned(seen: Seen, spawn: Spawn): void {
  const { id, type } = spawn
  const label = switchLine(spawn.prompt) || spawn.description
  const step = planSteps(seen).find(step => step.status === 'in_progress')?.text
  seen.agents.set(id, { id, label, type, model: spawn.model.replace(/^claude-/, ''), effort: undefined, status: 'running', step })
  // Past the limit the oldest finished one goes, else the oldest.
  while (seen.agents.size > MAX_AGENTS) {
    const all = [...seen.agents.values()]
    const old = all.find(agent => agent.status !== 'running') ?? all[0]
    if (old) seen.agents.delete(old.id)
  }
}

// True when the agent is still listed.
export function listedEffort(seen: Seen, id: string, effort: string): boolean {
  const agent = seen.agents.get(id)
  if (agent) agent.effort = effort
  return agent !== undefined
}

export function reported(seen: Seen, id: string, status: Exclude<AgentStatus, 'running'>): void {
  const agent = seen.agents.get(id)
  if (agent) agent.status = status
}

export const agentLine = (agent: Agent): string =>
  [agent.label, agent.type, agent.effort ? `${agent.model} ${agent.effort}` : agent.model].filter(Boolean).join(' · ')

// One tool use of the main conversation as the engine stores it (its ToolUseSummary).
export type Use = { tool: string; input: Record<string, unknown>; result?: unknown; isError?: true; agentId?: string }
// An agent the engine still lists, its status in the pane's words.
export type Listed = { status: AgentStatus; model?: string; effort?: string }

const stringOf = (value: unknown): string => (typeof value === 'string' ? value : '')

// One message of the main conversation as `$.session.messages()` returns it.
export type Row = { role: string; text: string; toolUses: Use[] }

// A skill the person ran by typing its command, which runs no tool.
const TYPED = /<command-name>\/([^<\s]+)<\/command-name>/

// A module that starts fresh (a reload, a resumed session) puts the main
// conversation's typed skills and tool uses through the steps the live hooks
// take, in order. An agent the engine no longer lists ended with its call. Both
// happen between turns, so no turn is open after.
export function replay(seen: Seen, catalog: Catalog, rows: Row[], at: { root: string; plugin: string; listed: Map<string, Listed> }): void {
  for (const row of rows) {
    const typed = row.role === 'user' && skillKey(TYPED.exec(row.text)?.[1] ?? '', at.plugin)
    if (typed && catalog.has(typed)) note(seen, typed, true)
    for (const use of row.toolUses) {
      const { tool, input, agentId } = use
      const key = tool === 'Read' ? readKey(stringOf(input.file_path), at.root) : tool === 'Skill' ? skillKey(stringOf(input.skill), at.plugin) : undefined
      if (key !== undefined && catalog.has(key)) note(seen, key, true)
      else if ((PLAN_TOOLS as readonly string[]).includes(tool)) planned(seen, tool, input, use)
      else if (tool === 'Agent' && agentId !== undefined) {
        const listed = at.listed.get(agentId)
        const type = stringOf(input.subagent_type) || 'general-purpose'
        spawned(seen, { id: agentId, prompt: stringOf(input.prompt), description: stringOf(input.description), type, model: listed?.model ?? stringOf(input.model) })
        if (listed?.effort !== undefined) listedEffort(seen, agentId, listed.effort)
        const status = listed?.status ?? (use.isError ? 'failed' : 'completed')
        if (status !== 'running') reported(seen, agentId, status)
      }
    }
  }
  newTurn(seen)
}

export function viewOf(catalog: Catalog, seen: Seen): View {
  const entries = (keys: Iterable<string>) => [...keys].flatMap(key => catalog.get(key) ?? [])
  const mark = (key: string): Mark => (seen.turn.has(key) ? 'active' : seen.session.has(key) ? 'used' : 'idle')
  const stage = catalog.get(seen.flow.at(-1) ?? '')
  // Running ones first, then the newest; the sort keeps that order within each.
  const agents = [...seen.agents.values()].reverse().sort((a, b) => Number(b.status === 'running') - Number(a.status === 'running'))
  const plan = planSteps(seen)
  const steps: StepView[] =
    plan.length > 0
      ? plan.map(step => ({ ...step, agents: agents.filter(agent => agent.step === step.text) }))
      : (stage?.outline?.steps ?? []).map(text => ({ text, status: undefined, agents: [] }))
  const placed = new Set(steps.flatMap(step => step.agents))
  const all = [...catalog.values()]
  return {
    stage,
    steps,
    next: (stage?.outline?.next ?? []).flatMap(name => nextEntry(catalog, name) ?? []),
    flow: entries(seen.flow),
    active: entries(seen.turn),
    agents: agents.filter(agent => !placed.has(agent)),
    groups: GROUPS.map(group => ({
      group,
      entries: all.filter(entry => entry.group === group).map(entry => ({ entry, mark: mark(entry.key) })),
    })).filter(g => g.entries.length > 0),
  }
}

type Labels = Record<Group | 'noStage' | 'turn' | 'flow' | 'agents' | 'running' | 'all' | 'none' | 'opened', string>

export const LABELS: Record<'English' | 'Korean', Labels> = {
  English: {
    noStage: 'No playbook yet', turn: 'This turn', flow: 'Flow', agents: 'Subagents', running: 'running',
    all: 'All playbooks and skills', none: 'none yet', opened: 'empstack pane opened.',
    Wayfind: 'Wayfind', Decide: 'Decide', Decompose: 'Decompose', Build: 'Build', Ship: 'Ship', 'Any stage': 'Any stage',
    Skills: 'Skills', Principles: 'Principles', TokenEconomizer: 'TokenEconomizer',
  },
  Korean: {
    noStage: '아직 playbook 없음', turn: '이번 턴', flow: '흐름', agents: '서브에이전트', running: '실행 중',
    all: '전체 목록', none: '아직 없음', opened: 'empstack 패널을 열었음.',
    Wayfind: '지도', Decide: '결정', Decompose: '분해', Build: '구현', Ship: '출하', 'Any stage': '공통',
    Skills: '스킬', Principles: '원칙', TokenEconomizer: 'TokenEconomizer',
  },
}

// `settings` is the text of ~/.claude/empstack/language.json. The pane has
// Korean and English words.
export function labelsFor(settings: string | undefined): Labels {
  try {
    return findLanguage(JSON.parse(settings ?? '').language)?.name === 'Korean' ? LABELS.Korean : LABELS.English
  } catch {
    return LABELS.English
  }
}
