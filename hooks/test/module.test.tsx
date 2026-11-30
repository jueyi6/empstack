import { expect, test } from 'claude-code/testing'
import type { TestBody } from 'claude-code/testing'
import type { AgentInfo } from 'claude-code'

// Runs under `claude plugin test .`: the hooks module as the engine loads it.

// The entry skill's stage step and skill folders the pane reads at session start.
const ENTRY = '# empstack\n\n## 1. Name the stage\n\n- **Build** (Bug fix, Feature): a change.\n- **Ship** (Shipping): a change to land.\n\n## Build\n'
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
    scroll: { offset: 0, bodyRows: 40 },
    view: {},
  },
} as const

// Stands for the engine. Resolves with the plugin's root, which its first read names.
const engine = (on: Parameters<TestBody>[1], language: string) => {
  let root = ''
  on('fs.read', (_, e) => {
    const entry = /^(.*)[\\/]skills[\\/]empstack[\\/]SKILL\.md$/.exec(e.path)
    if (entry) root = entry[1] ?? ''
    return { value: e.path.endsWith('language.json') ? language : ENTRY }
  })
  on('fs.list', () => ({ value: FOLDERS.map(name => ({ name, kind: 'dir' as const, size: 0, mtimeMs: 0, isLink: false })) }))
  on('session.info', () => ({ value: { transcriptPath: '/t.jsonl', configRoot: '/cfg', sysname: 'test' } }))
  on('command.register', () => ({ value: { command: 'empstack-panel' } }))
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('ui.panes', () => ({ value: [] }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('tool.call', () => ({ result: {} }))
  on('prompt.submit', (_, e) => ({ text: e.text }))
  return () => root
}

test('a playbook the session reads is its stage, on every surface', async ($, on) => {
  const root = engine(on, '{"language":"English"}')
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  await $.tool.call({ tool: 'Read', file_path: `${root()}/skills/empstack/playbooks/bug-fix.md` })

  for (const surface of ['terminal', 'desktop'] as const) {
    const ui = await $.ui.mount({ ...PANE, surface })
    expect((await ui.find({ type: 'Text', text: /^Stage/ }))?.text).toBe('Stage  Build · bug-fix')
    expect((await ui.find({ type: 'Text', text: /^Active/ }))?.text).toBe('Active  bug-fix')
    await ui.unmount()
  }
})

test('a new prompt clears what is active, and a group unfolds to its skills', async ($, on) => {
  const root = engine(on, '{"language":"Korean"}')
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  await $.tool.call({ tool: 'Read', file_path: `${root()}/skills/grill/SKILL.md` })
  await $.prompt.submit({ text: 'next', wait: false, origin: { kind: 'composer' } })

  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  expect((await ui.find({ type: 'Text', text: /^발동 중/ }))?.text).toBe('발동 중  아직 없음')
  await ui.press({ key: 'g-Skills' })
  expect((await ui.find({ type: 'Text', text: /^ +\S+ grill$/ }))?.text).toBe('  ✓ grill')
  await ui.unmount()
})

test('a subagent shows by its switch while it runs, and with a mark once it reports', async ($, on) => {
  engine(on, '{"language":"English"}')
  on('agent.spawn', () => ({ model: 'claude-opus-5-5', agentId: 'a1' }))
  on('agent.list', () => ({ value: [{ id: 'a1', effort: 'xhigh' }] as unknown as AgentInfo[] }))
  on('agent.report', (_, e) => ({ text: e.text }))
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  await $.agent.spawn({
    tool_use_id: 't1',
    prompt: 'Read worker.md first.\nSwitch: verifier\n',
    description: 'Verify the change',
    subagentType: 'general-purpose',
    provider: { plugin: 'engine', tier: 'core' },
    parentModel: 'claude-opus-5-5',
    background: true,
    fork: false,
  })

  let ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  expect((await ui.find({ type: 'Text', text: /verifier/ }))?.text).toBe('  ● verifier · general-purpose · opus-5-5 xhigh')
  await ui.unmount()

  await $.agent.report({ agentId: 'a1', subagentType: 'general-purpose', provider: { plugin: 'engine', tier: 'core' }, status: 'completed', text: 'Status: done' })
  ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  expect((await ui.find({ type: 'Text', text: /verifier/ }))?.text).toBe('  ✓ verifier · general-purpose · opus-5-5 xhigh')
  await ui.unmount()
})

test('a Read the pane cannot place still runs', async ($, on) => {
  engine(on, '')
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  expect(await $.tool.call({ tool: 'Read', file_path: 'C:\\elsewhere\\notes.md' })).toBeDefined()
})
