// What the empstack pane shows: every playbook and skill the plugin ships, in
// groups, which ones this session and this turn have loaded, and the subagents
// it started. No Node and no engine calls, so hooks/module.tsx draws it and node
// tests check it.
import { findLanguage } from './lib/language-names.mjs'
import { STAGES, stageCatalog } from './lib/stages.mjs'
import { switchLine } from './lib/switch-line.mjs'

const GROUPS = [...STAGES, 'Skills', 'Principles', 'TokenEconomizer'] as const
export type Group = (typeof GROUPS)[number]

// key is `playbook/<name>` or `skill/<folder>`.
export type Entry = { key: string; name: string; group: Group }
export type Catalog = Map<string, Entry>

export type AgentStatus = 'running' | 'completed' | 'failed' | 'stopped'
// `label` is the switch the brief names on its `Switch:` line, else the description.
// `effort` comes later, from the engine's agent list.
export type Agent = { id: string; label: string; type: string; model: string; effort: string | undefined; status: AgentStatus }
// What a spawn tells: `model` is the id it resolved to.
export type Spawn = { id: string; prompt: string; description: string; type: string; model: string }

// `playbook` is the last one the main session read: the stage it is at.
// `agents` keeps spawn order.
export type Seen = { session: Set<string>; turn: Set<string>; playbook: string | undefined; agents: Map<string, Agent> }

export type Mark = 'active' | 'used' | 'idle'
export type View = {
  stage: Entry | undefined
  active: Entry[]
  used: Entry[]
  agents: Agent[]
  groups: { group: Group; entries: { entry: Entry; mark: Mark }[] }[]
}

const MAX_AGENTS = 20

const skillGroup = (folder: string): Group =>
  folder.startsWith('principle-') ? 'Principles' : folder.startsWith('te-') ? 'TokenEconomizer' : 'Skills'

// `entry` is the entry skill's text, `skills` the folder names under skills/.
export function catalogOf(entry: string, skills: string[]): Catalog {
  const catalog: Catalog = new Map()
  const add = (entry: Entry) => catalog.set(entry.key, entry)
  for (const [stage, playbooks] of stageCatalog(entry) as [Group, string[]][])
    for (const name of playbooks) add({ key: `playbook/${name}`, name, group: stage })
  for (const folder of [...skills].sort())
    add({ key: `skill/${folder}`, name: folder.replace(/^principle-/, ''), group: skillGroup(folder) })
  return catalog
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
  const skills = `${canonical(root).replace(/\/$/, '')}/skills/`
  const file = canonical(path)
  if (!file.startsWith(skills)) return undefined
  const rest = file.slice(skills.length)
  const playbook = /^empstack\/playbooks\/([^/]+)\.md$/.exec(rest)
  if (playbook) return `playbook/${playbook[1]}`
  const skill = /^([^/]+)\/skill\.md$/.exec(rest)
  return skill ? `skill/${skill[1]}` : undefined
}

// The key of a skill the Skill tool or a slash command ran, when it is `plugin`'s.
export const skillKey = (skill: string, plugin: string): string | undefined =>
  skill.startsWith(`${plugin}:`) ? `skill/${skill.slice(plugin.length + 1)}` : undefined

export const unseen = (): Seen => ({ session: new Set(), turn: new Set(), playbook: undefined, agents: new Map() })

// A subagent's read counts as used, but only the main session moves the stage.
// True when the pane has something new to show.
export function note(seen: Seen, key: string, isMain: boolean): boolean {
  const isNew = !seen.turn.has(key)
  seen.session.add(key)
  seen.turn.add(key)
  if (!isMain || !key.startsWith('playbook/') || seen.playbook === key) return isNew
  seen.playbook = key
  return true
}

// True when something was active.
export function newTurn(seen: Seen): boolean {
  const had = seen.turn.size > 0
  seen.turn.clear()
  return had
}

export function spawned(seen: Seen, spawn: Spawn): void {
  const { id, type } = spawn
  const label = switchLine(spawn.prompt) || spawn.description
  seen.agents.set(id, { id, label, type, model: spawn.model.replace(/^claude-/, ''), effort: undefined, status: 'running' })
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
  [agent.label, agent.type, agent.effort ? `${agent.model} ${agent.effort}` : agent.model].join(' · ')

export function viewOf(catalog: Catalog, seen: Seen): View {
  const entries = (keys: Iterable<string>) => [...keys].flatMap(key => catalog.get(key) ?? [])
  const mark = (key: string): Mark => (seen.turn.has(key) ? 'active' : seen.session.has(key) ? 'used' : 'idle')
  const all = [...catalog.values()]
  return {
    stage: seen.playbook === undefined ? undefined : catalog.get(seen.playbook),
    active: entries(seen.turn),
    used: entries(seen.session),
    // Running ones first, then the newest; the sort keeps that order within each.
    agents: [...seen.agents.values()].reverse().sort((a, b) => Number(b.status === 'running') - Number(a.status === 'running')),
    groups: GROUPS.map(group => ({
      group,
      entries: all.filter(entry => entry.group === group).map(entry => ({ entry, mark: mark(entry.key) })),
    })).filter(g => g.entries.length > 0),
  }
}

type Labels = Record<Group | 'now' | 'stage' | 'active' | 'used' | 'agents' | 'running' | 'all' | 'none' | 'opened', string>

export const LABELS: Record<'English' | 'Korean', Labels> = {
  English: {
    now: 'Now', stage: 'Stage', active: 'Active', used: 'This session', agents: 'Subagents', running: 'running', all: 'All', none: 'none yet',
    opened: 'empstack pane opened.',
    Wayfind: 'Wayfind', Decide: 'Decide', Decompose: 'Decompose', Build: 'Build', Ship: 'Ship', 'Any stage': 'Any stage',
    Skills: 'Skills', Principles: 'Principles', TokenEconomizer: 'TokenEconomizer',
  },
  Korean: {
    now: '지금', stage: '단계', active: '발동 중', used: '이번 세션', agents: '서브에이전트', running: '실행 중', all: '전체', none: '아직 없음',
    opened: 'empstack 패널을 열었음.',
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
