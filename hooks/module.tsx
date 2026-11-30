import type { EngineInterface, Register } from 'claude-code'

import { LABELS, agentLine, catalogOf, labelsFor, listedEffort, newTurn, note, readKey, reported, skillKey, spawned, unseen, viewOf } from './panel'
import type { AgentStatus, Catalog, Entry, Group, Mark } from './panel'
import { register as tools } from './tools'

// The plugin's one hooks module (Claude Code loads one per plugin). tools.ts
// changes how tools are described. The rest keeps the empstack pane: every
// skill and playbook, the stage the session is at, what it has loaded, and
// the subagents it started.
const PANE = 'empstack'
const COMMAND = 'empstack-panel'
const ACTIVE = '#58cf8c'
const MARK: Record<Mark, string> = { active: '● ', used: '✓ ', idle: '  ' }
const STATUS: Record<AgentStatus, string> = { running: '● ', completed: '✓ ', failed: '✗ ', stopped: '✗ ' }

let catalog: Catalog = new Map()
let labels = LABELS.English
const seen = unseen()
// Opened once per load, so a pane the person closed stays closed.
let isOpened = false
const unfolded = new Set<Group>()

const load = async ($: EngineInterface) => {
  const root = $.plugin.root
  const [entry, folders, info] = await Promise.all([
    $.fs.read(`${root}/skills/empstack/SKILL.md`),
    $.fs.list(`${root}/skills`),
    $.session.info(),
  ])
  catalog = catalogOf(entry, folders.filter(f => f.kind === 'dir').map(f => f.name))
  const settings = info.configRoot === undefined ? undefined : await $.fs.read(`${info.configRoot}/empstack/language.json`).catch(() => undefined)
  labels = labelsFor(settings)
}

const open = async ($: EngineInterface, placement?: 'widget') => {
  isOpened = true
  await $.ui.open({ id: PANE, title: 'empstack', ...(placement && { placement }) })
}

// Awaited, so the catalog is there before the first skill the session opens.
const start = async ($: EngineInterface) => {
  const [, panes] = await Promise.all([
    load($).catch(() => undefined),
    $.ui.panes(),
    $.command.register({ name: COMMAND, description: 'Open the empstack pane: its skills and playbooks, and which ones this session loaded' }),
  ])
  // A reload leaves the pane drawn by the old module; open it again so its buttons are live.
  if (panes.some(pane => pane.id === PANE)) await open($)
}

const isMain = (e: object) => (e as { agentId?: string }).agentId === undefined

// The pane only watches: a failure here costs it one update, never the event.
const show = ($: EngineInterface, key: () => string | undefined, fromMain: boolean) => {
  try {
    const shown = key()
    if (shown === undefined || !catalog.has(shown)) return
    if (!isOpened) void open($, 'widget').catch(() => undefined)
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
    const running = view.agents.filter(agent => agent.status === 'running').length
    const names = (list: Entry[]) => (list.length === 0 ? labels.none : list.map(entry => entry.name).join(', '))
    const toggle = (group: Group) => () => {
      if (!unfolded.delete(group)) unfolded.add(group)
      $.ui.invalidate('ui.render')
    }

    return (
      <Box flexDirection="column">
        <Text bold>{labels.now}</Text>
        <Text wrap="wrap">{`${labels.stage}  ${view.stage ? `${labels[view.stage.group]} · ${view.stage.name}` : labels.none}`}</Text>
        <Text wrap="wrap" color={ACTIVE}>{`${labels.active}  ${names(view.active)}`}</Text>
        <Box flexDirection="column" marginTop={1}>
          <Text bold>{`${labels.used} ${view.used.length}`}</Text>
          <Text wrap="wrap" dimColor>{names(view.used)}</Text>
        </Box>
        {view.agents.length > 0 && (
          <Box flexDirection="column" marginTop={1}>
            <Text bold>{`${labels.agents} ${view.agents.length}${running > 0 ? ` · ${labels.running} ${running}` : ''}`}</Text>
            {view.agents.map(agent => (
              <Text wrap="wrap" color={agent.status === 'running' ? ACTIVE : undefined} dimColor={agent.status !== 'running'}>
                {`  ${STATUS[agent.status]}${agentLine(agent)}`}
              </Text>
            ))}
          </Box>
        )}
        <Box flexDirection="column" marginTop={1}>
          <Text bold>{`${labels.all} ${catalog.size}`}</Text>
          {view.groups.map(({ group, entries }) => (
            <Box flexDirection="column">
              <Button key={`g-${group}`} plain onPress={toggle(group)}>
                {`${unfolded.has(group) ? '∨' : '>'} ${labels[group]} ${entries.filter(x => x.mark !== 'idle').length}/${entries.length}`}
              </Button>
              {unfolded.has(group) &&
                entries.map(({ entry, mark }) => (
                  <Text color={mark === 'active' ? ACTIVE : undefined} dimColor={mark === 'idle'}>{`  ${MARK[mark]}${entry.name}`}</Text>
                ))}
            </Box>
          ))}
        </Box>
      </Box>
    )
  })
}
