// The sidebar: what it keeps open or folded, and its drawing. What it draws comes from panel.ts and the files that hold each value.
import type { EngineInterface, Register } from 'claude-code'

import { contextNow, sessionAutocompact } from './compaction'
import { report } from './config'
import { cancel, connect, disconnect, pasted, steps } from './connect'
import { updateFailure } from './cli-update'
import { isRestartDue } from './desktop-sync'
import { PLAN, plan } from './agy'
import { asking, isCodexMissing, limits } from './guests'
import { failed, fresh, guests, lost, notes, usable } from './guest-models'
import { io } from './io'
import { DEFAULT_OPEN, EVERY_KEY, announce, fillOf, hiddenTools, levelOf, linesOf, overlaidBreakdown, readingOf, sizeText, startOf, systemNames } from './lib/context-card.mjs'
import type { GroupName, Hidden, Light, Line, SystemNames } from './lib/context-card.mjs'
import { STAGES } from './lib/stages.mjs'
import { CLAUDE_CALLS, COMPANIES } from './lib/switchboard.mjs'
import { TIPS } from './lib/tips.mjs'
import { openRules, ruleCount } from './secret-masking'
import { LABELS, agentLine, agentNumbers, cacheText, claudeLimits, foldStep, isFolded, jobLine, limitRows, nested, note, picked, runLine, viewOf } from './panel'
import type { Agent, AgentStatus, Entry, Group, Guests, Link, List, Mark, StepStatus, SwitchEdit, SwitchRow, SwitchesView, Tally } from './panel'
import { overlayHealth, overlayShrink } from './prompt-overlay'
import { spinner } from './running'
import { catalog, ready, seen } from './seen'
import { archives, cacheTtl, compaction, keptDays, suggestions } from './settings'
import { agentTypes, uncopied } from './spawn'
import { openTab, showTab, tab, tabView, totalsPane } from './totals'
import { applyEdit } from './switch-edits'
import { board, isSidebarOn, labels, started } from './switches'

export const PANE = 'empstack'
// A terminal draws Hangul, kana and Han two cells wide.
const cellsOf = (text: string) => [...text].reduce((n, c) => n + (/[\u1100-\u115f\u2e80-\ua4cf\uac00-\ud7a3\uf900-\ufaff\uff00-\uff60]/.test(c) ? 2 : 1), 0)
// The Switches name column in cells, indent included: the longest name with its colon and a space. The size groups indent 4.
const SIZE_GROUPS: ReadonlySet<string> = new Set(['autocompact', 'subagent'])
// A model's long name pushes its own value, not every row's.
const switchNameWidth = ({ autocompact: _, unsized: __, ...switches }: SwitchesView) =>
  Math.max(
    ...Object.entries(switches).flatMap(([group, rows]) =>
      [rows].flat().flatMap(row => (typeof row === 'object' && row ? [(SIZE_GROUPS.has(group) ? 4 : 2) + cellsOf(row.name) + 2] : [])),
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

// Opened once per load, so a sidebar the person closed stays closed.
let isOpened = false
const unfolded = new Set<Fold>()
const folds = new Map<List, boolean>()
// Steps whose older finished subagents are open.
const openSteps = new Set<string>()
// Whether the subagents' rows also list their calls by tool.
let areCallsOpen = false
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
const LIMIT_LEVEL = { low: undefined, near: NOW, full: FAILED }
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

export const remeasured = () => {
  measured += 1
}

// After a /clear or a resume the context card starts from a new first reading.
export function forgetReadings() {
  remeasured()
  firstReading = undefined
  parts = undefined
  announced.path = ''
}

// The pane title carries the plugin version, read once at session start from the plugin manifest.
let version = ''
export async function readVersion($: EngineInterface) {
  const manifest = JSON.parse(await $.fs.read(`${$.plugin.root}/.claude-plugin/plugin.json`)) as { version?: unknown }
  version = typeof manifest.version === 'string' ? manifest.version : ''
}

// The desktop app ends a session's process while it is idle and starts it again, so what the person closed is kept by conversation.
const CLOSED = 'sidebar-closed/'
const KEPT_CLOSED = 100
export async function openAtStart($: EngineInterface) {
  isOpened = (await $.store.get(CLOSED + (await $.session.id()))) !== undefined
  if (!isOpened) await open($, 'widget')
}

// What the person has open here, kept by conversation as well: read when the pane is first drawn for one, written when a draw finds it changed.
const VIEW = 'sidebar-view/'
const KEPT_VIEWS = 100
const viewNow = () => ({ ...tabView(), unfolded: [...unfolded], folds: [...folds], openSteps: [...openSteps], areCallsOpen, opened: [...opened], detail })
let keptView: { sid: string; read: Promise<void>; text: string } | undefined
let viewSaves: Promise<unknown> = Promise.resolve()

function showView(view: Partial<ReturnType<typeof viewNow>>) {
  const refill = <T,>(set: Set<T>, items: readonly T[] = []) => {
    set.clear()
    for (const item of items) set.add(item)
  }
  showTab(view)
  refill(unfolded, view.unfolded)
  refill(openSteps, view.openSteps)
  folds.clear()
  for (const [list, isFolded] of view.folds ?? []) folds.set(list, isFolded)
  areCallsOpen = view.areCallsOpen === true
  opened = new Set(view.opened ?? DEFAULT_OPEN)
  detail = view.detail === true
}

function readView($: EngineInterface, sid: string) {
  const mine = { sid, text: '', read: Promise.resolve() }
  mine.read = $.store.get(VIEW + sid).catch(() => undefined).then(view => {
    if (view !== undefined && keptView === mine) showView(view as Partial<ReturnType<typeof viewNow>>)
    mine.text = JSON.stringify(viewNow())
  })
  return mine
}

async function keepView($: EngineInterface) {
  const sid = await $.session.id()
  const mine = keptView !== undefined && keptView.sid === sid ? keptView : (keptView = readView($, sid))
  await mine.read
  const view = viewNow()
  const text = JSON.stringify(view)
  if (text === mine.text) return
  mine.text = text
  viewSaves = viewSaves.then(async () => {
    // Set anew, so the one in use is the last to go.
    await $.store.delete(VIEW + sid)
    await $.store.set(VIEW + sid, view)
    for (const key of (await $.store.keys()).filter(key => key.startsWith(VIEW)).slice(0, -KEPT_VIEWS)) await $.store.delete(key)
  }).catch(error => report($, 'sidebar view', error))
}

async function keepClosed($: EngineInterface) {
  await $.store.set(CLOSED + (await $.session.id()), true)
  const old = (await $.store.keys()).filter(key => key.startsWith(CLOSED)).slice(0, -KEPT_CLOSED)
  for (const key of old) await $.store.delete(key)
}

export async function reopen($: EngineInterface) {
  await open($)
  await $.store.delete(CLOSED + (await $.session.id()))
}

// A terminal too narrow for the pane leaves it undrawn; its glance then stands in the status line until the pane is drawn.
let isUndrawn = false
export async function open($: EngineInterface, placement?: 'widget') {
  isOpened = true
  const at = await $.ui.open({ id: PANE, title: version ? `empstack v${version}` : 'empstack', ...(placement && { placement }) })
  // The desktop app's line names a guest model (guests.ts).
  isUndrawn = !at.isPlaced && !at.reason.startsWith('no-surface') && (await $.env.get('CLAUDE_CODE_ENTRYPOINT')) !== 'claude-desktop'
  await glanced($)
}

type Now = Awaited<ReturnType<typeof contextNow>>
const pointNow = (now: Now | undefined) => now && (compaction.isAutoOn && compaction.disabledBy === undefined ? now.point : now.max)
const usageText = ({ tokens }: Now, point: number) => (tokens === undefined ? `— / ${sizeText(point)}` : `${sizeText(tokens)} / ${sizeText(point)} (${Math.round((100 * tokens) / point)}%)`)

function stepNow() {
  const { stage, steps, agentTally } = viewOf(catalog, seen, board, started, undefined, labels)
  const step = steps.find(({ status }) => status === 'in_progress')
  return {
    stage: stage && `${labels[stage.group]} · ${stage.name}`,
    step: step && `${steps.filter(({ status }) => status === 'completed').length}/${steps.length} ${step.text}`,
    agents: agentTally.running > 0 ? `${labels.agents} · ${labels.running} ${agentTally.running}` : undefined,
  }
}

export async function glanced($: EngineInterface) {
  if (!isUndrawn) return
  try {
    const now = await contextNow($)
    const point = pointNow(now)
    if (!isUndrawn) return
    $.ui.status([point !== undefined && `${labels.context} ${usageText(now, point)}`, stepNow().step, '/empstack-sidebar'].filter(Boolean).join(' · '))
  } catch (error) {
    report($, 'status line', error)
  }
}

export function show($: EngineInterface, key: () => string | undefined, fromMain: boolean) {
  try {
    const shown = key()
    if (shown === undefined || !catalog.has(shown)) return
    if (!isOpened && isSidebarOn) void open($, 'widget').catch(() => undefined)
    if (note(seen, shown, fromMain)) $.ui.invalidate('ui.render')
  } catch {}
}

// A press moves the main view to a subagent's transcript, as the tasks list does.
async function viewed($: EngineInterface, agentId: string) {
  const { deny } = await $.ui.view({ agentId })
  if (deny) $.ui.toast(deny)
}

async function copied($: EngineInterface, code: Parameters<EngineInterface['ui']['copy']>[0]) {
  const { isCopied } = await $.ui.copy(code)
  $.ui.toast(isCopied ? labels.copied : labels.notCopiedText)
}

// A command counts only at the prompt's start, so it goes before the draft.
async function commanded($: EngineInterface, skill: string) {
  const { text } = await $.prompt.read()
  const { isFilled } = await $.prompt.fill({ text: `/${$.plugin.name}:${skill} ${text.replace(/^\/\S+\s*/, '')}` })
  if (!isFilled) $.ui.toast(labels.notFilled)
}

let refused: { line: string; reason: string } | undefined
let editing: string | undefined
// The open value is being typed, not picked from its lists.
let isTyping = false
// A Switches row's hover explanation, by what editing it changes.
const SWITCH_TIPS: Record<Exclude<SwitchEdit['kind'], 'option' | 'seat' | 'guest' | 'image' | 'cache' | 'compaction' | 'suggestions' | 'archive' | 'idleMin' | 'pruningSessions' | 'reader'>, string> = { session: 'switch/this session', autocompact: 'switch/model autocompact', subagent: 'switch/agent autocompact', retention: 'switch/transcripts' }
const SEAT_TIPS: Record<string, string> = { default: 'switch/no switch', [CLAUDE_CALLS]: 'switch/claude calls' }
const switchTip = ({ edit, name, link }: SwitchRow) =>
  link ? `switch/${link.company}` : edit?.kind === 'compaction' || edit?.kind === 'suggestions' || edit?.kind === 'archive'
    ? `switch/${edit.line}`
    : edit === undefined || edit.kind === 'option' ? `switch/${edit?.line ?? name}` : edit.kind === 'cache' ? 'switch/prompt cache' : edit.kind === 'guest' ? 'switch/guest model' : edit.kind === 'image' ? 'switch/image model' : edit.kind === 'seat' ? (SEAT_TIPS[edit.line] ?? 'switch/model switch') : edit.line === 'desktopSessionCleanupPeriodDays' ? 'switch/app transcripts' : SWITCH_TIPS[edit.kind]
const fieldKey = (edit: SwitchEdit) => `edit:${edit.kind === 'session' ? 'this session' : edit.line}`

// One edit at a time, so each reads what the one before wrote.
let edits = Promise.resolve()
function edited($: EngineInterface, edit: SwitchEdit, value: string, isKeptOpen = false) {
  // The app may wait for the person's yes, so its setting holds up no other edit.
  const isApp = edit.kind === 'archive'
  const done = (isApp ? Promise.resolve(undefined) : edits)
    .then(() => applyEdit($, edit, value))
    .catch((error: unknown) => {
      report($, `sidebar edit ${edit.line}`, error)
      return error instanceof Error ? error.message : String(error)
    })
    .then(reason => {
      refused = reason === undefined ? undefined : { line: edit.line, reason }
      if (reason === undefined && !isKeptOpen && editing === fieldKey(edit)) editing = undefined
      $.ui.invalidate('ui.render')
    })
  if (!isApp) edits = done
  return done
}

export const register = (on: Parameters<Register>[0]) => {
  on('ui.close', { id: PANE }, async ($, e, next) => {
    if (e.origin.kind === 'person') await keepClosed($).catch(error => report($, 'closed sidebar', error))
    return next(e)
  })

  // A prompt empstack submits is not the person's words, so its row draws empty; ctrl+o shows it dim.
  // The matcher keeps the person's own rows out of the redraws of a running mark, twice a second.
  on('ui.render', { component: 'UserMessage', props: { origin: { kind: 'plugin' } } }, async ($, e, next) => {
    const { origin, text, isExpanded } = e.props
    if (origin.kind !== 'plugin' || origin.name !== $.plugin.name) return next(e)
    const { Box, Text } = $.ui.resolve(e)
    return isExpanded ? <Text dimColor>{text}</Text> : <Box />
  })

  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    const { Box, Text, Button, Input, Select, Link: WebLink } = $.ui.resolve(e)
    if (isUndrawn) {
      isUndrawn = false
      $.ui.status(undefined)
    }
    await keepView($).catch(error => report($, 'sidebar view', error))
    const barOf = ({ tokens }: Now, point: number) => (
      <Box key="ctx-bar" width="100%" height={1} backgroundColor={TRACK}>
        <Box key="ctx-bar:fill" width={fillOf(tokens, point)} height={1} backgroundColor={LEVEL[levelOf(tokens, point)]} />
      </Box>
    )
    // Minimized in the desktop app: a click may not reach it, so it holds no button.
    if (e.props.placement === 'widget') {
      const [now] = await Promise.all([contextNow($).catch(() => undefined), ready])
      const point = pointNow(now)
      const { stage, step, agents } = stepNow()
      return (
        <Box flexDirection="column">
          {now !== undefined && point !== undefined && [<Text key="ctx" bold wrap="truncate">{`${labels.context} ${usageText(now, point)}`}</Text>, barOf(now, point)]}
          {stage && <Text wrap="truncate">{stage}</Text>}
          {step && <Text wrap="truncate" color={NOW}>{step}</Text>}
          {agents && <Text wrap="truncate" dimColor>{agents}</Text>}
        </Box>
      )
    }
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
    const field = (edit: Extract<SwitchEdit, { text: string }>, isUnreadable: boolean, lists: SwitchRow['lists']) => {
      const key = fieldKey(edit)
      drawn.add(key)
      if (editing !== key || !isTyping)
        return (
          pressed(
            <Button
              key={key}
              plain
              hover={{ underline: true }}
              onPress={() => {
                editing = editing === key ? undefined : key
                isTyping = lists === undefined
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
    const extra = ({ extra, lists }: SwitchRow) =>
      extra === undefined
        ? []
        : [
            <Text key="extra-gap" dimColor> </Text>,
            extra.edit ? field(extra.edit, false, lists) : extra.opens ? pressLink('open:rules', `[${extra.value}]`, () => openRules($)) : <Text key="extra" bold color={extra.isWarning ? NOW : VALUE}>{extra.value}</Text>,
          ]
    // Under the row, so a narrow pane still holds the row on one line.
    const lists = (row: SwitchRow, indent: number) => {
      const edit = row.extra?.edit ?? row.edit
      if (row.lists === undefined || edit === undefined || editing !== fieldKey(edit) || isTyping) return []
      const { parts, isFree } = row.lists
      const pick = (at: number, choice: string) => {
        if (choice !== labels.typeIt) return void edited($, edit, picked(parts, at, choice), parts.length > 1)
        isTyping = true
        $.ui.invalidate('ui.render')
      }
      return [
        <Box key={`lists:${edit.line}`} flexDirection="row" flexWrap="wrap" gap={1} paddingLeft={indent}>
          {parts.map(({ value, options }, i) => (
            <Select
              key={`list:${edit.line}:${i}`}
              value={value}
              options={[...options, ...(isFree && i === 0 ? [labels.typeIt] : [])].map(value => ({ value }))}
              {...(i === 0 ? { autoFocus: true as const } : {})}
              onSelect={(choice: string) => pick(i, choice)}
            />
          ))}
        </Box>,
      ]
    }
    const pressLink = (key: string, text: string, onPress: (press: { surface: typeof e.surface }) => Promise<void>, isMain = false) =>
      pressed(
        <Button key={key} plain hover={{ underline: true }} onPress={press => void onPress(press).catch(error => report($, key, error))}>
          <Text bold={isMain} color={isMain ? HEAD : undefined} dimColor={!isMain}>{text}</Text>
        </Button>,
      )
    const tabs = (
      <Box key="tabs" flexDirection="row" flexWrap="wrap" marginBottom={1}>
        {(['now', 'totals'] as const).flatMap((name, i) => [
          ...(i > 0 ? [<Text key="tab-gap" dimColor>{isTerminal ? ' │ ' : '│'}</Text>] : []),
          pressed(
            <Button key={`tab:${name}`} plain hover={{ underline: true }} onPress={() => openTab($, name)}>
              <Text bold={tab === name} color={tab === name ? HEAD : undefined} dimColor={tab !== name}>{name === 'now' ? labels.tabNow : labels.tabTotals}</Text>
            </Button>,
          ),
        ])}
      </Box>
    )
    if (tab === 'totals')
      return (
        <Box flexDirection="column">
          {tabs}
          {totalsPane($, { Box, Text, Button }, labels, tipped)}
        </Box>
      )
    const linkControls = ({ company, now }: NonNullable<SwitchRow['link']>) => {
      if (now.at === 'off') return [pressLink(`connect:${company}`, now.installs ? (company === PLAN ? labels.connectInstallAgy : labels.connectInstall) : labels.connect, () => connect($, company), true)]
      if (now.at === 'asking') return [<Text key="link-now" dimColor>{labels.starting}</Text>]
      const told = now.at === 'browser' && now.code ? labels.browserFar : now.at === 'on' ? labels.connected : now.at === 'key' && !now.watches ? labels.keyFar : now.at === 'installing' && company === PLAN ? labels.installingAgy : labels[now.at]
      return [
        <Text key="link-now" bold={now.at === 'on'} color={now.at === 'on' ? VALUE : NOW} wrap="wrap">{told}</Text>,
        <Text key="link-gap" dimColor>{isTerminal ? ' · ' : '·'}</Text>,
        now.at === 'on' ? pressLink(`disconnect:${company}`, labels.disconnect, () => disconnect($, company)) : pressLink(`cancel:${company}`, labels.cancel, () => cancel($, company)),
      ]
    }
    // Under the row of a company being connected: its page, and what has to be typed there or here.
    const linkNeeds = ({ company, now }: NonNullable<SwitchRow['link']>) =>
      now.at === 'browser' || now.at === 'key'
        ? [
            <Box key={`link-page:${company}`} flexDirection="row" flexWrap="wrap" paddingLeft={4}>
              <WebLink href={now.url} label={labels.openPage} />
              {now.at === 'browser' && now.code ? [<Text>{`  ${labels.enterCode} `}<Text bold>{now.code}</Text>{'  '}</Text>, pressLink(`copy:${company}`, labels.copy, press => copied($, { text: now.code ?? '', surface: press.surface }))] : null}
            </Box>,
            ...(now.at === 'key'
              ? [
                  <Box key={`link-key:${company}`} paddingLeft={4}>
                    <Input key={`key:${company}`} placeholder={labels.pasteKey} submitLabel={labels.connect} onSubmit={(value: string) => void pasted($, company, value).catch(error => report($, 'pasted key', error))} />
                  </Box>,
                ]
              : []),
          ]
        : []
    const controls = (row: SwitchRow) => row.link ? linkControls(row.link) : [...choices(row), ...extra(row)]
    const choices = (row: SwitchRow) => {
      const edit = row.edit
      if ((edit?.kind === 'option' || edit?.kind === 'cache' || edit?.kind === 'compaction' || edit?.kind === 'suggestions' || edit?.kind === 'archive') && row.options)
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
      if (edit && edit.kind !== 'option' && edit.kind !== 'cache' && edit.kind !== 'compaction' && edit.kind !== 'suggestions' && edit.kind !== 'archive') return [field(edit, row.unreadable !== undefined, row.lists)]
      return [<Text key="value" bold color={VALUE}>{row.value}</Text>]
    }
    const [session, now, , clockNow] = await Promise.all([sessionAutocompact($).catch(() => undefined), contextNow($).catch(() => undefined), ready, $.clock.now().catch(() => Date.now())])
    if (opened.has('parts') && parts?.at !== measured) {
      const at = measured
      const [usage, denied] = await Promise.all([$.session.usage({ breakdown: 'summary' }), io($).deniedTools?.()]).catch(() => [undefined, undefined] as const)
      if (usage) parts = { at, breakdown: usage.context.breakdown, hidden: hiddenTools(denied) }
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
    const guestsHere: Guests = Object.fromEntries(
      COMPANIES.map(company => {
        const guest = usable.has(company) ? guests.get(company) : undefined
        const trouble = failed.get(company) ?? lost.get(company)
        const link: Link = steps.get(company) ?? (guest && !trouble ? { at: 'on', note: notes.get(company), isNew: fresh.has(company) && !(company === 'gemini' && plan.isOn) } : asking.has(company) ? { at: 'asking' } : { at: 'off', installs: company === 'gpt' && isCodexMissing, ...(trouble && { trouble }) })
        return [company, { link, ...(guest && { id: guest.id, models: guest.models.map(model => model.id), images: guest.images?.map(model => model.id) }) }]
      }),
    )
    const planTrouble = failed.get(PLAN) ?? lost.get(PLAN)
    guestsHere[PLAN] = { link: steps.get(PLAN) ?? (plan.isOn && !planTrouble ? { at: 'on', isNew: fresh.has(PLAN) } : { at: 'off', installs: plan.isMissing, ...(planTrouble && { trouble: planTrouble }) }) }
    const view = viewOf(catalog, seen, board, started, session, labels, isRestartDue, agentTypes(), uncopied(), cacheTtl, keptDays, compaction, overlayHealth(), guestsHere, suggestions, archives, updateFailure, ruleCount())
    const fullWidth = switchNameWidth(view.switches)
    // Half of a terminal's pane at most, so the values keep room beside the names.
    const nameWidth = isTerminal ? Math.min(fullWidth, Math.max(20, Math.floor(e.props.bodyColumns / 2) - 2)) : fullWidth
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
    const markOf = (status: AgentStatus): Marked => (status === 'running' ? { mark: `${spinner()} `, color: NOW } : STATUS[status])
    const agentRows = (agents: Agent[], base: string) => {
      const { agents: rows, depths } = nested(agents)
      return rows.map(agent => agentRow(agent, base + '  '.repeat(depths.get(agent.id) ?? 0)))
    }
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
          {pressed(
            <Button key={`agent:${agent.id}`} plain hover={{ underline: true }} onPress={() => void viewed($, agent.id).catch(error => report($, 'subagent view', error))}>
              {row(indent, mark, `${agentLine(agent)}${tokens > 0 ? `  ${sizeText(tokens)}` : ''}`, agent.status !== 'running')}
            </Button>,
          )}
          {numbers.length > 0 && (
            <Text wrap="wrap">
              {`${indent}   `}
              {numbers.map((part, i) => <Text color={part.color}>{`${i > 0 ? '  ' : ''}${part.text}`}</Text>)}
            </Text>
          )}
          {areCallsOpen && tools.length > 0 && (
            <Box flexDirection="row" flexWrap="wrap" columnGap={2} paddingLeft={indent.length + 3}>
              {tools.map(([tool, count]) => <Text key={tool} dimColor>{`${tool.replace(/^mcp__.+?__/, '')} ×${count}`}</Text>)}
            </Box>
          )}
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
      if (rest.length === 0) return agentRows(agents, '     ')
      const isOpen = openSteps.has(text)
      const tokens = rest.reduce((n, agent) => n + agent.tokens, 0)
      return [
        ...agentRows(shown, '     '),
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
        ...(isOpen ? agentRows(rest, '     ') : []),
      ]
    }
    const shownSteps = view.steps.filter(step => !isStepsFolded || step.status === 'in_progress' || step.agents.some(agent => agent.status === 'running'))
    const shownAgents = view.agents.filter(agent => !folded('agents', view.agents.length) || agent.status === 'running')
    const shownInStep = ({ text, agents }: { text: string; agents: Agent[] }) => (openSteps.has(text) ? agents : foldStep(agents).shown)
    const hasCalls = [...shownAgents, ...shownSteps.flatMap(shownInStep)].some(agent => Object.keys(agent.calls).length > 0)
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
    const point = pointNow(now)
    const contextCard = now !== undefined && point !== undefined && (
      <Box key="ctx" flexDirection="column" marginBottom={1}>
        {tipped(
          'ui/context',
          0,
          <Box key="ctx-line:usage" flexDirection="row" flexWrap="wrap">
            <Text bold>{labels.context}</Text>
            <Text> </Text>
            <Text>{usageText(now, point)}</Text>
          </Box>,
        )}
        {barOf(now, point)}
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

    const cacheUntil = now?.cacheUntil
    const spent = [
      ...limitRows(claudeLimits(now?.limits ?? []), clockNow, labels, labels.claudeLimit).map(row => ({ ...row, tip: 'ui/claude limit' })),
      ...limitRows(limits, clockNow, labels).map(row => ({ ...row, tip: 'ui/gpt limit' })),
      ...limitRows(plan.limits, clockNow, labels, labels.geminiLimit).map(row => ({ ...row, tip: 'ui/gemini limit' })),
      ...(cacheUntil !== undefined && cacheUntil > clockNow ? [{ name: labels.cacheHeld, value: cacheText(cacheUntil, labels), level: 'low' as const, tip: 'ui/cache held' }] : []),
    ]
    const limitCard = spent.length > 0 && (
      <Box key="limits" flexDirection="column" marginBottom={1}>
        {spent.map(({ name, value, level, tip }, i) =>
          tipped(
            tip,
            0,
            <Box key={`limit:${i}`} flexDirection="row" flexWrap="wrap">
              <Text bold>{name}</Text>
              <Text>{'  '}</Text>
              <Text color={LIMIT_LEVEL[level]}>{value}</Text>
            </Box>,
          ),
        )}
      </Box>
    )

    const pane = (
      <Box flexDirection="column">
        {tabs}
        {contextCard}
        {limitCard}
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
            {shownSteps.map(step => (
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
              <Box key="agents-head" flexDirection="row" flexWrap="wrap" columnGap={2}>
                {view.agents.length > 0 ? header('agents', view.agents.length, agentsText) : <Text bold>{agentsText}</Text>}
                {hasCalls && (
                  <Button
                    key="agent-tools"
                    plain
                    hover={{ underline: true }}
                    onPress={() => {
                      areCallsOpen = !areCallsOpen
                      $.ui.invalidate('ui.render')
                    }}
                  >
                    <Text dimColor>{`${areCallsOpen ? '∨' : '>'} ${labels.agentCalls}`}</Text>
                  </Button>
                )}
              </Box>,
            )}
            {agentRows(shownAgents, '  ')}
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
        {view.jobs.length > 0 && (
          <Box flexDirection="column" marginTop={1}>
            {tipped('ui/jobs', 2, header('jobs', view.jobs.length, `${labels.jobs} ${tallyText(view.jobTally)}`))}
            {view.jobs.filter(job => !folded('jobs', view.jobs.length) || job.status === 'running').map(job => row('  ', markOf(job.status), jobLine(job, clockNow, labels), job.status !== 'running'))}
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
                  {unfolded.has(group) && entries.map(({ entry, mark }) => {
                    const line = row('    ', MARK[mark], entry.name, mark === 'idle')
                    const [kind, skill] = entry.key.split('/')
                    return tipped(entry.key, 6, kind === 'skill' && skill ? <Button key={`fill:${entry.key}`} plain hover={{ underline: true }} onPress={() => void commanded($, skill).catch(error => report($, 'skill command', error))}>{line}</Button> : line)
                  })}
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
              [labels.guestsName, 'ui/guests', [{ rows: view.switches.guests }]],
              [
                labels.autocompactName,
                'ui/autocompact',
                [
                  { rows: [...view.switches.compaction, view.switches.adaptive, view.switches.adaptiveIdle, ...(view.switches.thisSession ? [view.switches.thisSession] : [])] },
                  { title: labels.builtinSizes, tipKey: 'ui/builtin sizes', rows: view.switches.autocompact },
                  { folded: 'sizes', rows: view.switches.unsized },
                  { title: labels.agentSizes, tipKey: 'ui/agent sizes', rows: view.switches.subagent },
                ],
              ],
              [labels.cacheName, 'ui/prompt cache', [{ rows: view.switches.cache }]],
              [labels.transcriptsName, 'ui/transcripts', [{ rows: view.switches.transcripts }]],
              [labels.inputName, 'ui/prompt input', [{ rows: view.switches.suggestions }]],
              [labels.modelsName, 'ui/models', [{ notes: view.switches.modelsNote, rows: view.switches.models }]],
              [labels.callsName, 'ui/claude calls', [{ notes: view.switches.claudeCallsNote, rows: view.switches.claudeCalls }]],
              [labels.desktopName, 'ui/desktop', [{ rows: view.switches.desktop }]],
            ] as [string, string, { title?: string; tipKey?: string; folded?: string; notes?: readonly string[]; rows: SwitchRow[] }[]][]
          ).filter(([, , groups]) => groups.some(group => group.rows.length > 0)).map(([title, headKey, groups], i) => {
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
              {groups.flatMap(({ title: sub, tipKey, folded, notes, rows: all }) => {
                const rows = folded === undefined || opened.has(folded) ? all : []
                return [
                ...(folded !== undefined && all.length > 0 ? [<Box key={`switch-fold:${folded}`} paddingLeft={2}>{opener(folded, `${labels.otherModels} ${all.length}${labels.unit}`)}</Box>] : []),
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
                  const inset = sub !== undefined || folded !== undefined ? 4 : 2
                  const nameCells = cellsOf(row.name) + 2
                  const isAbove = nameWidth < fullWidth && nameCells > nameWidth - inset
                  return [
                    tipped(
                      switchTip(row),
                      inset + 2,
                    <Box key={`switch:${id}`} flexDirection={isAbove ? 'column' : 'row'} paddingLeft={inset - SQUARE}>
                      <Box flexDirection="row" width={isAbove ? undefined : Math.max(nameWidth - inset, nameCells) + SQUARE}>
                        <Box key="mark" width={SQUARE}>{row.isClaudeCode ? claudeMark : null}</Box>
                        <Text dimColor>{`${row.name}:`}</Text>
                      </Box>
                      {row.unreadable !== undefined ? (
                        <Box paddingLeft={isAbove ? nameWidth - inset + SQUARE : 0}>
                          <Text wrap="wrap">
                            <Text color={FAILED}>{`${row.unreadable} → ${row.value}`}</Text>
                            {hint}
                          </Text>
                        </Box>
                      ) : (
                        <Box flexDirection="row" flexWrap="wrap" paddingLeft={isAbove ? nameWidth - inset + SQUARE : 0}>
                          {controls(row)}
                          {hint}
                        </Box>
                      )}
                    </Box>,
                    ),
                    ...(row.link ? linkNeeds(row.link) : []),
                    ...(row.link?.now.at === 'on' && row.link.now.isNew
                      ? [
                          <Box key={`switch-try:${id}`} paddingLeft={inset + 2}>
                            <Text color={NOW} wrap="wrap">{labels.tryIt.replace('{name}', row.link.company === 'gpt' ? 'GPT' : 'Gemini')}</Text>
                          </Box>,
                        ]
                      : []),
                    ...(row.unreadable !== undefined && row.edit
                      ? [
                          <Box key={`fix:${id}`} flexDirection="row" flexWrap="wrap" paddingLeft={nameWidth}>
                            {controls(row)}
                          </Box>,
                        ]
                      : []),
                    ...lists(row, inset + 2),
                    ...(why !== undefined
                      ? [
                          <Box key={`refused:${id}`} paddingLeft={nameWidth}>
                            <Text color={FAILED} wrap="wrap">{`${labels.notSaved} ${why}`}</Text>
                          </Box>,
                        ]
                      : []),
                    ...(row.problem !== undefined
                      ? [
                          <Box key={`switch-problem:${id}`} paddingLeft={nameWidth}>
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
