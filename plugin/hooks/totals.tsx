// The sidebar's Totals tab: what every session on this computer used. Each turn's end writes
// down what its calls used, in here and with no program started, so a deleted session still counts; pressing the tab adds it all up.
import type { EngineInterface, TurnStepResult } from 'claude-code'

import { configDir, report, stateRoot } from './config'
import { NO_NODE, nodeHere } from './guests'
import type { Labels } from './panel'
import { isSidebarOn } from './switches'

type Row = { key: string; calls: number; cost: number; hit: number }
type Period = {
  calls: number
  cost: number
  hit: number
  saved: number
  broken: { count: number; cost: number }
  who: Row[]
  models: Row[]
  projects: Row[]
  unpriced: { key: string; calls: number; tokens: number }[]
}
const PERIODS = ['7', '30', 'all'] as const
type Totals = { at: number; periods: Record<(typeof PERIODS)[number], Period>; days: [string, number][] }

const TIMEOUT_MS = 10 * 60_000
// A copy is written whole each time, so past this size the session starts another.
const COPY_MAX = 256 * 1024
const SHOWN = 5
const CHART_ROWS = 5
const CHART_DAYS = { 7: 7, 30: 30, all: 60 }
const BAR = 'suggestion'
const FAILED = 'error'

export const TABS = ['now', 'totals', 'memory'] as const
export let tab: (typeof TABS)[number] = 'now'
let period: (typeof PERIODS)[number] = '30'
let totals: Totals | undefined
let failure: string | undefined
let isCounting = false

export const tabView = () => ({ tab, period })
export function showTab(view: Partial<ReturnType<typeof tabView>>) {
  tab = TABS.find(name => name === view.tab) ?? 'now'
  period = PERIODS.find(name => name === view.period) ?? '30'
}

export function openTab($: EngineInterface, name: typeof tab) {
  tab = name
  if (name === 'totals') void count($)
  $.ui.invalidate('ui.render')
}

let calls: object[] = []
const loops = new Set<string>()
let copy = { session: '', name: '', text: '' }
let writing: Promise<unknown> = Promise.resolve()

export function noteCall(agentId: string | undefined, { usage }: TurnStepResult) {
  if (!usage || !isSidebarOn) return
  const { model, input_tokens, output_tokens, cache_read_input_tokens, cache_creation_input_tokens, ephemeral_1h_input_tokens } = usage
  const loop = agentId ?? 'main'
  calls.push({ timestamp: new Date().toISOString(), isSidechain: agentId !== undefined, agent: agentId, isFirst: !loops.has(loop), model, usage: { input_tokens, output_tokens, cache_read_input_tokens, cache_creation_input_tokens, cache_creation: { ephemeral_1h_input_tokens } } })
  loops.add(loop)
}

// One write at a time, so an older one never lands over a newer.
export function keepUsage($: EngineInterface) {
  writing = writing.then(() => writeCopy($)).catch(error => report($, 'usage kept', error))
  return writing
}

async function writeCopy($: EngineInterface) {
  if (calls.length === 0) return
  const added = calls
  calls = []
  const [session, cwd, entrypoint, state] = await Promise.all([$.session.id(), $.session.cwd(), $.env.get('CLAUDE_CODE_ENTRYPOINT'), stateRoot($)])
  if (copy.session !== session || copy.text.length > COPY_MAX) copy = { session, name: `${session}.${Date.now()}`, text: '' }
  copy.text += added.map(call => `${JSON.stringify({ ...call, cwd, entrypoint })}\n`).join('')
  await $.fs.write(`${state}/usage-kept/${copy.name}.jsonl`, copy.text)
}

async function count($: EngineInterface) {
  if (isCounting) return
  isCounting = true
  try {
    const node = await nodeHere($)
    if (node === undefined) throw new Error(NO_NODE)
    const [config, state] = await Promise.all([configDir($), stateRoot($)])
    const { exitCode, stdout, stderr } = await $.process.run([node, `${$.plugin.root}/hooks/usage-totals.mjs`, state, `${config}/projects`], { timeoutMs: TIMEOUT_MS })
    if (exitCode !== 0) throw new Error(/^\w*Error.*$/m.exec(stderr)?.[0] ?? `exit ${exitCode}`)
    totals = JSON.parse(stdout) as Totals
    failure = undefined
  } catch (error) {
    failure = error instanceof Error ? error.message : String(error)
    report($, 'usage totals', error)
  } finally {
    isCounting = false
    $.ui.invalidate('ui.render')
  }
}

const usd = (cost: number) => `$${cost.toLocaleString('en-US', cost < 10 ? { minimumFractionDigits: 2, maximumFractionDigits: 2 } : { maximumFractionDigits: 0 })}`
const percent = (share: number) => `${Math.round(100 * share)}%`
const monthDay = (day: string) => day.slice(5).split('-').map(Number).join('/')
const nameOf = (key: string, labels: Labels) =>
  ({ sessions: labels.cacheMain, subagents: labels.cacheSub, runs: labels.runs, temp: labels.tempFolders })[key] ?? (key.split('/').at(-1) || key).replace(/^claude-/, '').replace(/-\d{8}$/, '')

// The last `length` days up to `at`, a day without use as 0.
export function dailyOf(days: readonly [string, number][], at: number, length: number): [string, number][] {
  const costs = new Map(days)
  const two = (n: number) => String(n).padStart(2, '0')
  return Array.from({ length }, (_, i) => {
    const day = new Date(at)
    day.setDate(day.getDate() - (length - 1 - i))
    const name = `${day.getFullYear()}-${two(day.getMonth() + 1)}-${two(day.getDate())}`
    return [name, costs.get(name) ?? 0]
  })
}

export function totalsPane($: EngineInterface, { Box, Text, Button }: { Box: any; Text: any; Button: any }, labels: Labels, tipped: (key: string | undefined, indent: number, ...items: unknown[]) => any) {
  const link = (key: string, text: string, isOn: boolean, onPress: () => void) => (
    <Box key={`totals-press:${key}`}>
      <Button key={`totals:${key}`} plain hover={{ underline: true }} onPress={onPress}>
        <Text bold={isOn} color={isOn ? BAR : undefined} dimColor={!isOn}>{text}</Text>
      </Button>
    </Box>
  )
  const gap = (key: string) => <Text key={key}>{'  '}</Text>
  const line = (key: string, left: string, right: string, isHead = false) => (
    <Box key={key} justifyContent="space-between" paddingLeft={isHead ? 0 : 2}>
      <Text bold={isHead} wrap="truncate-middle">{left}</Text>
      <Text bold={isHead}>{right}</Text>
    </Box>
  )
  // A tab a conversation came back with was not pressed.
  if (!totals && failure === undefined) void count($)
  const shown = totals?.periods[period]
  const status = isCounting ? (totals ? labels.counting : labels.countingFirst) : totals ? labels.asOf.replace('{at}', new Date(totals.at).toLocaleTimeString(labels.locale, { hour: '2-digit', minute: '2-digit', hour12: false })) : ''
  const names = { 7: labels.last7, 30: labels.last30, all: labels.allTime }
  const group = (title: string, rows: Row[], cost: number) => {
    const rest = rows.slice(SHOWN)
    return (
      <Box key={`totals-group:${title}`} flexDirection="column" marginTop={1}>
        <Text bold>{title}</Text>
        {rows.slice(0, SHOWN).map(row => line(`totals-row:${title}:${row.key}`, nameOf(row.key, labels), `${usd(row.cost)}  ${percent(cost > 0 ? row.cost / cost : 0)}`))}
        {rest.length > 0 && line(`totals-row:${title}:rest`, labels.restOf.replace('{n}', String(rest.length)), usd(rest.reduce((sum, row) => sum + row.cost, 0)))}
      </Box>
    )
  }
  const chart = () => {
    const days = dailyOf(totals!.days, totals!.at, CHART_DAYS[period])
    const [topDay, top] = days.reduce((best, day) => (day[1] > best[1] ? day : best))
    return (
      <Box key="totals-chart" flexDirection="column" marginTop={1}>
        {line('totals-chart-head', labels.daily, top > 0 ? `${labels.highest} ${usd(top)} (${monthDay(topDay)})` : '', true)}
        <Box key="totals-bars" flexDirection="row" alignItems="flex-end" height={CHART_ROWS} width="100%">
          {days.map(([day, cost]) => <Box key={`bar:${day}`} flexGrow={1} height={cost > 0 ? Math.max(1, Math.round((CHART_ROWS * cost) / top)) : 0} backgroundColor={BAR} />)}
        </Box>
        <Box key="totals-dates" justifyContent="space-between">
          <Text dimColor>{monthDay(days[0]![0])}</Text>
          <Text dimColor>{monthDay(days.at(-1)![0])}</Text>
        </Box>
      </Box>
    )
  }
  return (
    <Box flexDirection="column">
      <Box key="totals-periods" flexDirection="row" flexWrap="wrap">
        {PERIODS.flatMap((name, i) => [
          ...(i > 0 ? [gap(`totals-gap:${name}`)] : []),
          link(name, names[name], period === name, () => {
            period = name
            $.ui.invalidate('ui.render')
          }),
        ])}
        {!isCounting && [gap('totals-gap:reload'), link('reload', labels.reload, false, () => openTab($, 'totals'))]}
      </Box>
      {status !== '' && <Text dimColor wrap="wrap">{status}</Text>}
      {failure !== undefined && !isCounting && <Text color={FAILED} wrap="wrap">{`${labels.totalsFailed} ${failure}`}</Text>}
      {shown && [
        tipped(
          'ui/totals cost',
          0,
          <Box key="totals-sum" flexDirection="column" marginTop={1}>
            {line('totals-cost', usd(shown.cost), `${shown.calls.toLocaleString('en-US')} ${labels.calls}`, true)}
            <Text dimColor>{labels.atListPrice}</Text>
          </Box>,
        ),
        chart(),
        <Box key="totals-cache" flexDirection="column" marginTop={1}>
          {tipped('ui/totals hit', 2, line('totals-hit', labels.cacheHit, percent(shown.hit), true))}
          {[...shown.who, ...shown.models.slice(0, SHOWN)].map(row => line(`totals-hit:${row.key}`, nameOf(row.key, labels), percent(row.hit)))}
          {line('totals-saved', labels.cacheSaved, usd(shown.saved))}
          {tipped('ui/totals broken', 2, line('totals-broken', `${labels.cacheBroken} ${shown.broken.count}${labels.times}`, usd(shown.broken.cost)))}
        </Box>,
        group(labels.byWho, shown.who, shown.cost),
        group(labels.byModel, shown.models, shown.cost),
        group(labels.byProject, shown.projects, shown.cost),
        shown.unpriced.length > 0 && (
          <Box key="totals-unpriced" flexDirection="column" marginTop={1}>
            <Text bold>{labels.noPrice}</Text>
            {shown.unpriced.slice(0, SHOWN).map(({ key, calls }) => line(`totals-unpriced:${key}`, nameOf(key, labels), `${calls.toLocaleString('en-US')} ${labels.calls}`))}
          </Box>
        ),
      ]}
    </Box>
  )
}
