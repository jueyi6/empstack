import { expect, test } from 'claude-code/testing'
import type { FoundElement, TestBody } from 'claude-code/testing'
import type { AgentInfo, SessionMessage } from 'claude-code'

// Runs under `claude plugin test .`: the hooks module as the engine loads it.

// The entry skill's stage step and skill folders the pane reads at session start.
const ENTRY = '# empstack\n\n## 1. Name the stage\n\n- **Build** (Bug fix, Feature): a change.\n- **Ship** (Shipping): a change to land.\n\n## Build\n'
const BUG_FIX = '### Bug fix\n\n1. Reproduce it yourself. Then more.\n2. **Plan the fix.** Cross a boundary? `architect`.\n\n**Next:** the **Shipping** playbook, or another **Build** playbook.\n'
const FOLDERS = ['empstack', 'grill', 'principle-prove-it-works']
const PANE = {
  plugin: 'empstack',
  component: 'Pane',
  requestId: 'empstack',
  props: {
    title: 'empstack',
    isFocused: false,
    bodyColumns: 40,
    placement: 'dock',
    scroll: { offset: 0, bodyRows: 60 },
    view: {},
  },
} as const
const SPAWN = {
  tool_use_id: 't1',
  description: 'Verify the change',
  subagentType: 'general-purpose',
  provider: { plugin: 'engine', tier: 'core' },
  parentModel: 'claude-opus-5-5',
  background: true,
  fork: false,
} as const

// A row as the pane draws it: its whole text, and the colors of its marks,
// the Texts nested in it. Green is the theme's success, yellow its warning.
const shown = (row: FoundElement | undefined) => ({
  text: row?.text,
  marks: (row?.children ?? []).flatMap(child =>
    typeof child === 'object' && child !== null && 'props' in child ? [(child as FoundElement).props.color] : [],
  ),
})

// What the engine holds: language.json, the switchboard, and the main
// conversation when the module starts.
type World = { language?: string; switches?: string; history?: () => SessionMessage[] }

// Stands for the engine. `root` is the plugin's root, which its first read names;
// `opens` counts the pane's opens.
const engine = (on: Parameters<TestBody>[1], { language = '', switches = '', history = () => [] }: World = {}) => {
  let root = ''
  let opens = 0
  on('session.messages', () => ({ value: history() }))
  on('fs.read', (_, e) => {
    const entry = /^(.*)[\\/]skills[\\/]empstack[\\/]SKILL\.md$/.exec(e.path)
    if (entry) root = entry[1] ?? ''
    const file = e.path.endsWith('language.json') ? language : e.path.endsWith('switches.md') ? switches : undefined
    return { value: file ?? (e.path.endsWith('bug-fix.md') ? BUG_FIX : ENTRY) }
  })
  on('fs.list', (_, e) => {
    const isPlaybooks = /playbooks$/.test(e.path)
    const names = isPlaybooks ? ['bug-fix.md'] : FOLDERS
    return { value: names.map(name => ({ name, kind: isPlaybooks ? ('file' as const) : ('dir' as const), size: 0, mtimeMs: 0, isLink: false })) }
  })
  on('session.info', () => ({ value: { transcriptPath: '/t.jsonl', configRoot: '/cfg', sysname: 'test' } }))
  on('command.register', () => ({ value: { command: 'empstack-panel' } }))
  on('ui.open', () => {
    opens++
    return { value: { isPlaced: true } }
  })
  on('ui.panes', () => ({ value: [] }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('tool.call', () => ({ result: {} }))
  on('prompt.submit', (_, e) => ({ text: e.text }))
  on('agent.spawn', () => ({ model: 'claude-opus-5-5', agentId: 'a1' }))
  return { root: () => root, opens: () => opens }
}

test('a playbook the session reads is its stage, with its steps and what comes next, on every surface', async ($, on) => {
  const { root, opens } = engine(on, { language: '{"language":"English"}' })
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  await $.tool.call({ tool: 'Read', file_path: `${root()}/skills/empstack/playbooks/bug-fix.md` })
  expect(opens()).toBe(1)

  for (const surface of ['terminal', 'desktop'] as const) {
    const ui = await $.ui.mount({ ...PANE, surface })
    const text = async (pattern: RegExp) => (await ui.find({ type: 'Text', text: pattern }))?.text
    expect(await text(/^Build · /)).toBe('Build · Bug fix')
    expect(await text(/› Build$/)).toBe(' › Build')
    expect(await text(/Reproduce/)).toBe(' · Reproduce it yourself')
    expect(await text(/Plan the fix/)).toBe(' · Plan the fix')
    expect(shown(await ui.find({ type: 'Text', text: /^Flow/ }))).toEqual({ text: 'Flow  Bug fix ● → Shipping → Build', marks: ['warning'] })
    expect(await text(/^This turn/)).toBe('This turn  Bug fix')
    await ui.unmount()
  }
})

test('a stage a Next line names reads in the pane\'s language', async ($, on) => {
  const { root } = engine(on, { language: '{"language":"한국어"}' })
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  await $.tool.call({ tool: 'Read', file_path: `${root()}/skills/empstack/playbooks/bug-fix.md` })

  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  expect((await ui.find({ type: 'Text', text: /^구현 · / }))?.text).toBe('구현 · Bug fix')
  expect((await ui.find({ type: 'Text', text: /^흐름/ }))?.text).toBe('흐름  Bug fix ● → Shipping → 구현')
  await ui.unmount()
})

test('the task list is the steps, with a subagent under the step it started in', async ($, on) => {
  const { root } = engine(on, { language: '{"language":"English"}' })
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  await $.tool.call({ tool: 'Read', file_path: `${root()}/skills/empstack/playbooks/bug-fix.md` })
  await $.tool.call({
    tool: 'mcp__ccd_turn__update_plan',
    items: [
      { content: 'Reproduce it', status: 'completed' },
      { content: 'Fix it', status: 'in_progress' },
      { content: 'Verify it', status: 'pending' },
    ],
  })
  await $.agent.spawn({ ...SPAWN, prompt: 'Read worker.md first.\nSwitch: bug-fix\n' })

  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  const row = async (pattern: RegExp) => shown(await ui.find({ type: 'Text', text: pattern }))
  expect(await row(/Reproduce it$/)).toEqual({ text: ' ✓ Reproduce it', marks: ['success', undefined] })
  expect(await row(/Fix it$/)).toEqual({ text: ' ● Fix it', marks: ['warning', 'warning'] })
  expect(await row(/Verify it$/)).toEqual({ text: ' ○ Verify it', marks: [undefined, undefined] })
  expect(await row(/bug-fix ·/)).toEqual({ text: '     ● bug-fix · general-purpose · opus-5-5', marks: ['warning', 'warning'] })
  await ui.unmount()
})

test('a new prompt clears the turn, and the folded list opens to a group of skills', async ($, on) => {
  const { root } = engine(on, { language: '{"language":"Korean"}' })
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  await $.tool.call({ tool: 'Read', file_path: `${root()}/skills/grill/SKILL.md` })
  await $.prompt.submit({ text: 'next', wait: false, origin: { kind: 'composer' } })

  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  expect((await ui.find({ type: 'Text', text: /^아직 playbook/ }))?.text).toBe('아직 playbook 없음')
  expect((await ui.find({ type: 'Text', text: /^이번 턴/ }))?.text).toBe('이번 턴  아직 없음')
  await ui.press({ key: 'all' })
  await ui.press({ key: 'g-Skills' })
  expect(shown(await ui.find({ type: 'Text', text: /^ +\S+ grill$/ }))).toEqual({ text: '    ✓ grill', marks: ['success', undefined] })
  await ui.unmount()
})

test('a subagent with no task list shows by its switch while it runs, and with a mark once it reports', async ($, on) => {
  engine(on, { language: '{"language":"English"}' })
  on('agent.list', () => ({ value: [{ id: 'a1', effort: 'xhigh' }] as unknown as AgentInfo[] }))
  on('agent.report', (_, e) => ({ text: e.text }))
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  await $.agent.spawn({ ...SPAWN, prompt: 'Read worker.md first.\nSwitch: verifier\n' })

  let ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  expect(shown(await ui.find({ type: 'Text', text: /verifier/ }))).toEqual({
    text: '  ● verifier · general-purpose · opus-5-5 xhigh',
    marks: ['warning', 'warning'],
  })
  await ui.unmount()

  await $.agent.report({ agentId: 'a1', subagentType: 'general-purpose', provider: { plugin: 'engine', tier: 'core' }, status: 'completed', text: 'Status: done' })
  ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  expect(shown(await ui.find({ type: 'Text', text: /verifier/ }))).toEqual({
    text: '  ✓ verifier · general-purpose · opus-5-5 xhigh',
    marks: ['success', undefined],
  })
  await ui.unmount()
})

test('a module that starts fresh shows the conversation so far', async ($, on) => {
  // Read as the module asks, once it has read its entry skill and so named its root.
  const conversation = (root: string): SessionMessage[] => [
    { role: 'user', text: 'fix the parser', toolUses: [] },
    {
      role: 'assistant',
      text: '',
      toolUses: [
        { tool_use_id: 'u1', tool: 'Read', input: { file_path: `${root}/skills/empstack/playbooks/bug-fix.md` } },
        {
          tool_use_id: 'u2',
          tool: 'mcp__ccd_turn__update_plan',
          input: { items: [{ content: 'Reproduce it', status: 'completed' }, { content: 'Fix it', status: 'in_progress' }] },
        },
        { tool_use_id: 'u3', tool: 'Agent', input: { prompt: 'Read worker.md first.\nSwitch: bug-fix\n', description: 'Fix', subagent_type: 'general-purpose' }, agentId: 'a1' },
      ],
    },
  ]
  const { root } = engine(on, { language: '{"language":"English"}', history: () => conversation(root()) })
  on('agent.list', () => ({ value: [{ id: 'a1', status: 'completed', model: 'claude-opus-5-5', effort: 'xhigh' }] as unknown as AgentInfo[] }))
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })

  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  const row = async (pattern: RegExp) => shown(await ui.find({ type: 'Text', text: pattern }))
  expect((await ui.find({ type: 'Text', text: /^Build · / }))?.text).toBe('Build · Bug fix')
  expect(await row(/Reproduce it$/)).toEqual({ text: ' ✓ Reproduce it', marks: ['success', undefined] })
  expect(await row(/bug-fix ·/)).toEqual({ text: '     ✓ bug-fix · general-purpose · opus-5-5 xhigh', marks: ['success', undefined] })
  expect((await ui.find({ type: 'Text', text: /^This turn/ }))?.text).toBe('This turn  none yet')
  await ui.unmount()
})

test('with the pane switched off, it opens only by its command', async ($, on) => {
  const { root, opens } = engine(on, { language: '{"language":"English"}', switches: 'mode: balanced\npane: off   # on: the pane opens by itself\n' })
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  await $.tool.call({ tool: 'Read', file_path: `${root()}/skills/empstack/playbooks/bug-fix.md` })
  expect(opens()).toBe(0)
  await $.command.run({ command: 'empstack-panel', args: '', origin: { kind: 'composer' }, presentation: { isFullscreen: false, columns: 120 } })
  expect(opens()).toBe(1)
})

test('a Read the pane cannot place still runs', async ($, on) => {
  engine(on)
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  expect(await $.tool.call({ tool: 'Read', file_path: 'C:\\elsewhere\\notes.md' })).toBeDefined()
})
