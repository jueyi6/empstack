import type { AgentInfo, EngineInterface, Register } from 'claude-code'

import { PLAN_TOOLS } from './lib/plan.mjs'
import { STAGES } from './lib/stages.mjs'
import { parseSwitches } from './lib/switchboard.mjs'
import {
  LABELS,
  PLAYBOOKS,
  agentLine,
  catalogOf,
  labelsFor,
  listedEffort,
  newTurn,
  note,
  planned,
  readKey,
  replay,
  reported,
  skillKey,
  spawned,
  unseen,
  viewOf,
} from './panel'
import type { Agent, AgentStatus, Catalog, Entry, Group, Listed, Mark, StepStatus } from './panel'
import { register as tools } from './tools'

// The plugin's one hooks module (Claude Code loads one per plugin). tools.ts
// changes how tools are described. The rest keeps the empstack pane: the
// workflow the session is in, what this turn opened, the subagents it started,
// and every skill and playbook.
const PANE = 'empstack'
const COMMAND = 'empstack-panel'
// Theme keys, so the shades follow the person's theme: green is done, yellow
// is now, red failed. A mark with no color is waiting and draws dim.
const DONE = 'success'
const NOW = 'warning'
const FAILED = 'error'
const MAIN_STAGES = STAGES.filter(stage => stage !== 'Any stage')
type Marked = { mark: string; color?: string }
const MARK: Record<Mark, Marked> = { active: { mark: '● ', color: NOW }, used: { mark: '✓ ', color: DONE }, idle: { mark: '  ' } }
const STATUS: Record<AgentStatus, Marked> = {
  running: { mark: '● ', color: NOW },
  completed: { mark: '✓ ', color: DONE },
  failed: { mark: '✗ ', color: FAILED },
  stopped: { mark: '✗ ', color: FAILED },
}
// `outline` marks a playbook step no task list tracks.
const STEP: Record<StepStatus | 'outline', Marked> = {
  completed: { mark: '✓ ', color: DONE },
  in_progress: { mark: '● ', color: NOW },
  pending: { mark: '○ ' },
  outline: { mark: '· ' },
}

type Fold = Group | 'all'

// The engine's agent statuses in the pane's words.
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
// Opened once per load, so a pane the person closed stays closed.
let isOpened = false
// `pane: off` in the switchboard: only /empstack-panel opens it.
let isPaneOn = true
const unfolded = new Set<Fold>()

const load = async ($: EngineInterface) => {
  const root = $.plugin.root
  const [entry, folders, files, info] = await Promise.all([
    $.fs.read(`${root}/skills/empstack/SKILL.md`),
    $.fs.list(`${root}/skills`),
    $.fs.list(`${root}/${PLAYBOOKS}`),
    $.session.info(),
  ])
  const config = (name: string) =>
    info.configRoot === undefined ? undefined : $.fs.read(`${info.configRoot}/empstack/${name}`).catch(() => undefined)
  const [playbooks, settings, board] = await Promise.all([
    Promise.all(
      files
        .filter(f => f.kind === 'file' && f.name.endsWith('.md'))
        .map(async f => [f.name.slice(0, -'.md'.length), await $.fs.read(`${root}/${PLAYBOOKS}/${f.name}`)] as const),
    ),
    config('language.json'),
    config('switches.md'),
  ])
  catalog = catalogOf(entry, folders.filter(f => f.kind === 'dir').map(f => f.name), new Map(playbooks))
  labels = labelsFor(settings)
  isPaneOn = parseSwitches(board ?? '').pane === 'on'
}

const open = async ($: EngineInterface, placement?: 'widget') => {
  isOpened = true
  await $.ui.open({ id: PANE, title: 'empstack', ...(placement && { placement }) })
}

// Awaited, so the catalog is there before the first skill the session opens.
const start = async ($: EngineInterface) => {
  const [, panes, rows, agents] = await Promise.all([
    load($).catch(() => undefined),
    $.ui.panes(),
    $.session.messages().catch(() => []),
    $.agent.list().catch(() => []),
    $.command.register({ name: COMMAND, description: 'Open the empstack pane: the workflow this session is in, and every skill and playbook' }),
  ])
  // Every start is a fresh load (the first, a reload, a resume), so the pane
  // starts empty: it rebuilds what the session opened so far.
  try {
    const listed = new Map<string, Listed>(agents.map(agent => [agent.id, { status: LISTED[agent.status], model: agent.model, effort: agent.effort?.toString() }]))
    replay(seen, catalog, rows.flatMap(row => row.toolUses), { root: $.plugin.root, plugin: $.plugin.name, listed })
  } catch {
    // the pane starts empty
  }
  // A reload leaves the pane drawn by the old module; open it again so its buttons are live.
  if (panes.some(pane => pane.id === PANE)) await open($)
}

const isMain = (e: object) => (e as { agentId?: string }).agentId === undefined

// The pane only watches: a failure here costs it one update, never the event.
const show = ($: EngineInterface, key: () => string | undefined, fromMain: boolean) => {
  try {
    const shown = key()
    if (shown === undefined || !catalog.has(shown)) return
    if (!isOpened && isPaneOn) void open($, 'widget').catch(() => undefined)
    if (note(seen, shown, fromMain)) $.ui.invalidate('ui.render')
  } catch {
    // the pane misses this one
  }
}

export const register: Register = (on, options) => {
  tools(on, options)

  on('session.start', async ($, e, next) => {
    await start($).catch(() => undefined)
    return next(e)
  })

  on('command.run', { command: COMMAND }, async $ => {
    await open($).catch(() => undefined)
    return { text: labels.opened }
  })

  on('skill.prompt', async ($, e, next) => {
    show($, () => skillKey(e.skill, $.plugin.name), isMain(e))
    return next(e)
  })

  on('tool.call', { tool: ['Read'] }, async ($, e, next) => {
    show($, () => (e.tool === 'Read' ? readKey(e.file_path, $.plugin.root) : undefined), isMain(e))
    return next(e)
  })

  on('tool.call', { tool: PLAN_TOOLS }, async ($, e, next) => {
    const result = await next(e)
    try {
      if (!isMain(e)) return result
      planned(seen, e.tool, e, result)
      $.ui.invalidate('ui.render')
    } catch {
      // the pane misses this one
    }
    return result
  })

  on('prompt.submit', async ($, e, next) => {
    if (newTurn(seen)) $.ui.invalidate('ui.render')
    return next(e)
  })

  on('agent.spawn', async ($, e, next) => {
    const result = await next(e)
    const id = result.agentId
    if (id === undefined) return result
    try {
      spawned(seen, { id, prompt: e.prompt, description: e.description, type: e.subagentType, model: result.model })
      $.ui.invalidate('ui.render')
      // The spawn does not carry the effort; the engine's agent list does.
      void $.agent
        .list()
        .then(list => {
          const effort = list.find(agent => agent.id === id)?.effort
          if (effort !== undefined && listedEffort(seen, id, String(effort))) $.ui.invalidate('ui.render')
        })
        .catch(() => undefined)
    } catch {
      // the pane misses this one
    }
    return result
  })

  on('agent.report', async ($, e, next) => {
    reported(seen, e.agentId, e.status)
    $.ui.invalidate('ui.render')
    return next(e)
  })

  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    const { Box, Text, Button } = $.ui.resolve(e)
    const view = viewOf(catalog, seen)
    // A stage a Next line names reads in the pane's words.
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
    const agentRow = (agent: Agent, indent: string) => row(indent, STATUS[agent.status], agentLine(agent), agent.status !== 'running')
    const current = view.stage?.group
    const last = view.flow.length - 1
    const running = view.agents.filter(agent => agent.status === 'running').length

    return (
      <Box flexDirection="column">
        <Text bold wrap="wrap">{view.stage ? `${labels[view.stage.group]} · ${view.stage.name}` : labels.noStage}</Text>
        <Box flexDirection="row" flexWrap="wrap">
          {MAIN_STAGES.map((stage, i) => (
            <Text bold={stage === current} color={stage === current ? NOW : undefined} dimColor={stage !== current}>
              {`${i > 0 ? ' › ' : ''}${labels[stage]}`}
            </Text>
          ))}
        </Box>
        {view.steps.length > 0 && (
          <Box flexDirection="column" marginTop={1}>
            {view.steps.map(step => (
              <Box flexDirection="column">
                {row(' ', STEP[step.status ?? 'outline'], step.text, step.status === 'completed')}
                {step.agents.map(agent => agentRow(agent, '     '))}
              </Box>
            ))}
          </Box>
        )}
        <Box flexDirection="column" marginTop={1}>
          {view.flow.length > 0 && (
            <Text wrap="wrap">
              {`${labels.flow}  `}
              {view.flow.map((entry, i) => [
                `${i > 0 ? ' → ' : ''}${entry.name} `,
                <Text color={i === last ? NOW : DONE}>{i === last ? '●' : '✓'}</Text>,
              ])}
              {view.next.map(entry => ` → ${nameOf(entry)}`)}
            </Text>
          )}
          <Text wrap="wrap" color={NOW}>{`${labels.turn}  ${names(view.active)}`}</Text>
        </Box>
        {view.agents.length > 0 && (
          <Box flexDirection="column" marginTop={1}>
            <Text bold>{`${labels.agents} ${view.agents.length}${running > 0 ? ` · ${labels.running} ${running}` : ''}`}</Text>
            {view.agents.map(agent => agentRow(agent, '  '))}
          </Box>
        )}
        <Box flexDirection="column" marginTop={1}>
          <Button key="all" plain onPress={toggle('all')}>
            {`${unfolded.has('all') ? '∨' : '>'} ${labels.all} ${seen.session.size}/${catalog.size}`}
          </Button>
          {unfolded.has('all') &&
            view.groups.map(({ group, entries }) => (
              <Box flexDirection="column">
                <Button key={`g-${group}`} plain onPress={toggle(group)}>
                  {`  ${unfolded.has(group) ? '∨' : '>'} ${labels[group]} ${entries.filter(x => x.mark !== 'idle').length}/${entries.length}`}
                </Button>
                {unfolded.has(group) &&
                  entries.map(({ entry, mark }) => row('    ', MARK[mark], entry.name, mark === 'idle'))}
              </Box>
            ))}
        </Box>
      </Box>
    )
  })
}
