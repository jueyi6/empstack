// A made-up bug fix, played on the real sidebar. pane.mjs appends this to the module test's stubbed engine.
test('scene', async ($, on) => {
  const isKorean = 'LANG' === 'ko'
  const t = (en: string, ko: string) => (isKorean ? ko : en)
  let tokens = 24_300
  let agents: unknown[] = []
  const firstRequest = (input: number) => `{"type":"assistant","message":{"usage":{"input_tokens":3,"cache_creation_input_tokens":${input},"cache_read_input_tokens":0,"output_tokens":9}}}\n`
  const world = engine(on, {
    language: JSON.stringify({ language: t('English', '한국어') }),
    usage: () => ({ tokens, window: 300_000 }),
    agents: () => agents as AgentInfo[],
    disk: { '/t/subagents/agent-a1.jsonl': firstRequest(9_800), '/t/subagents/agent-a2.jsonl': firstRequest(10_400) },
  })
  on('agent.report', (_, e) => ({ text: e.text }))

  const frames: unknown[] = []
  const shot = async (caption: string) => {
    await world.clock.advance(2_500)
    const ui = await $.ui.mount({ ...PANE, props: { ...PANE.props, bodyColumns: 62 }, surface: 'desktop' })
    const { drawn } = ui as unknown as { drawn: unknown }
    frames.push({ caption, tree: typeof drawn === 'function' ? await drawn.call(ui) : drawn })
    await ui.unmount()
  }
  const steps = [
    t('Reproduce the missing last row', '마지막 행이 빠지는 버그 재현'),
    t('Find the cause', '원인 찾기'),
    t('Failing test first, then the fix', '실패하는 테스트 먼저, 그다음 수정'),
    t('Run the original repro again', '처음 재현을 다시 실행'),
    t('Open the PR', 'PR 열기'),
  ]
  const plan = (now: number) =>
    $.tool.call({
      tool: 'mcp__ccd_turn__update_plan',
      items: steps.map((content, i) => ({ content, status: i < now ? 'completed' : i === now ? 'in_progress' : 'pending' })),
    } as never)
  const read = (path: string) => $.tool.call({ tool: 'Read', file_path: `${world.root()}/skills/${path}` })
  const EXPLORE = { subagentType: 'Explore', provider: { plugin: 'engine', tier: 'core' } }
  const WORKS = { subagentType: 'empstack:worker', provider: { plugin: 'empstack', tier: 'user' } }
  const spawn = (type: object, name: string, model: string, effort: string) => $.agent.spawn({ ...SPAWN, ...type, model, effort, prompt: `Read worker.md first.\nSwitch: ${name}\n` } as never)
  const uses = async (agentId: string, tools: string[]) => {
    for (const tool of tools) await $.tool.call({ tool, file_path: '/repo/src/csv.ts', pattern: 'rows', command: 'npm test', agentId } as never)
  }
  const agent = (id: string, status: string, effort: string, tokenCount: number, output: number) => ({ id, status, effort, tokenCount, usage: [{ output_tokens: output }] })
  const report = (agentId: string, type: object) => $.agent.report({ agentId, ...type, status: 'completed', text: 'Status: done' } as never)

  await $.session.start(START)
  await read('empstack/SKILL.md')
  await read('empstack/playbooks/bug-fix.md')
  await plan(0)
  tokens = 41_200
  await shot(t('You report a bug. Its playbook opens.', '버그를 알리면 맞는 플레이북이 열립니다'))

  await plan(1)
  tokens = 58_600
  await spawn(EXPLORE, 'explorer', 'claude-haiku-5-5', 'low')
  await uses('a1', ['Read', 'Read', 'Grep', 'Read'])
  agents = [agent('a1', 'running', 'low', 21_400, 900)]
  await shot(t('A small search runs on a small model.', '작은 검색은 작은 모델이 맡습니다'))

  const explored = agent('a1', 'completed', 'low', 26_100, 1_400)
  agents = [explored]
  await report('a1', EXPLORE)
  await plan(2)
  tokens = 79_500
  await shot(t('The failing test comes before the fix.', '고치기 전에 실패하는 테스트부터 씁니다'))

  await plan(3)
  tokens = 96_800
  await spawn(WORKS, 'verifier', 'claude-opus-5-6', 'medium')
  await uses('a2', ['Read', 'Bash', 'Bash'])
  agents = [explored, agent('a2', 'running', 'medium', 30_200, 1_900)]
  await shot(t('An agent that did not write it hunts for bugs.', '코드를 쓰지 않은 에이전트가 버그를 찾습니다'))

  agents = [explored, agent('a2', 'completed', 'medium', 38_700, 2_600)]
  await report('a2', WORKS)
  await read('empstack/playbooks/opening-a-pr.md')
  await plan(4)
  tokens = 108_300
  await shot(t('Proved, it moves on to Ship.', '증명이 끝나면 출하로 넘어갑니다'))

  throw new Error(`FRAMES<<${JSON.stringify(frames)}>>FRAMES`)
}, 60_000)
