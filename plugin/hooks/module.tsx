// Claude Code supplies the 'claude-code' types when it loads this module; no .d.ts for them exists on disk.
// Learn the module API from the built-in plugin-authoring skill and the code here. Searching the disk finds nothing.
import type { EngineInterface, Register } from 'claude-code'

import { readUpdate, updateCli } from './cli-update'
import { act, autocompact, begin, carry, compacted, isPersons, recount, request, restarted, sizeOf, stepSize, stepped, summaryOf, unsent } from './compaction'
import type { Request } from './compaction'
import { attendance, report } from './config'
import { syncDesktop, takeDesktopNote } from './desktop-sync'
import { register as events, turnStarted } from './events'
import { draw } from './images'
import { armWake, forgetWakes, spoke, stirred, WAKE_PROMPT } from './idle-compaction'
import { followAll, named, offered, routed, spawnedOn, step as guestStep } from './guests'
import { io } from './io'
import { CONTEXT_TOOL_DESCRIPTION } from './lib/compaction.mjs'
import { workerContract } from './lib/contract.mjs'
import { isCount } from './lib/guest-turns.mjs'
import { holdBack } from './lib/mcp-instructions.mjs'
import { MEMORY_TOOL } from './lib/memory.mjs'
import { readKeys, readsOwnSkills } from './lib/own-files.mjs'
import { PLAN_TOOLS, planItems } from './lib/plan.mjs'
import { withShape } from './lib/summary.mjs'
import { REPOSITORY_TOOL } from './lib/repository.mjs'
import { isHeadless } from './lib/te/config.mjs'
import { isMessages } from './lib/tool-output-fold.mjs'
import { memoryNews, offerMemory, readsMemory, remember, rereadFacts } from './memory'
import { compactedAway, forgetConversation, pickFor, pickForAgent, picked, saved, sawResults } from './memory-give'
import { memoryForAgent } from './memory-start'
import { checkReported, readyCheck, repository, startCheck } from './memory-check'
import { readyImport, startImport } from './memory-import'
import { calledTool, newTurn, planned, resumed, skillKey, spawned } from './panel'
import { forgetLimits, limitNote } from './plan-limits'
import { keptOut, lookForNew, refusedUnchecked } from './plugin-gate'
import { register as pretool } from './pretool'
import { register as pruning } from './pruning'
import { isModelCall } from './lib/secret-masking.mjs'
import { hides, masked, onlyAdds, readsLists, readRules, refusal } from './secret-masking'
import { installRun } from './install-check'
import { forgetRules, overlaid } from './prompt-overlay'
import { START as START_SESSION, firstPrompt, lateNotes, raisedStart, startOnAnyTurn } from './raise'
import { agentTurnEnded, children, endRecord, forgetRunning, heard, link, met, readAgents, recordChild, register as running, replayed, sessionStarted, turning } from './running'
import { loadCatalog, ready, readyAfter, seen } from './seen'
import { readArchives, readCacheTtl, readCompaction, readKeptDays, readSuggestions } from './settings'
import { PANE, forgetReadings, glanced, open, openAtStart, readVersion, reopen, register as sidebar, remeasured, show } from './sidebar'
import { commandRun, commandUnfinished, skillCalled, skillRead, skillTyped, skillUnfinished, typedUnfinished } from './skill-check'
import { pruneSkills, recordSkill, recordsOf } from './skill-records'
import { changedSpawn, findAgents, lacksAgentTool, newTurnCopies, registerCopies, restartCopies, settling, startsNone } from './spawn'
import { countCall, forgetSpent, keepSpent, turnEnded } from './spend'
import { board, isAdaptive, labels, loadConfigs, readLanguages, reread, started, syncBoard } from './switches'
import { keepUsage, noteCall } from './totals'
import { folded, saw, withNote } from './tool-output-fold'
import { register as teCommands } from './te-commands'
import { register as tools } from './tools'

const COMMAND = 'empstack-sidebar'
const LEGACY_COMMAND = 'empstack-panel'
const AUTOCOMPACT = 'empstack-adaptive-autocompact'
const LEGACY_AUTOCOMPACT = 'empstack-session-autocompact'

// A /clear or a resume in the running process ends the conversation with no session.start; the next prompt replays the one that took its place.
let isReplayDue = false

async function replay($: EngineInterface, isRewind = false) {
  isReplayDue = false
  await ready
  const [rows, agents] = await Promise.all([$.session.messages().catch(() => []), $.agent.list().catch(() => [])])
  replayed($, rows, agents, isRewind)
  $.ui.invalidate('ui.render')
}

// A rewind keeps the session and ends nothing. It shows at the next prompt, where the row the last turn ended with is not in the conversation.
// `session.load` would say it at once, but Claude Code before 2.1.346 may not know that event and then loads none of this module.
let endedWith: string | undefined
async function lastRow($: EngineInterface) {
  const rows = await $.session.messages({ last: 1 })
  return Array.isArray(rows) ? rows[0]?.uuid : undefined
}
async function isRewound($: EngineInterface) {
  return endedWith !== undefined && !Array.isArray(await $.session.messages({ after: endedWith }))
}

// Claude Code refuses a plugin's tool in a session with no built-in tools (--tools "").
const listContextTool = async ($: EngineInterface) =>
  (await $.tool.list()).some(tool => !tool.mcp) &&
  $.tool.register({
    name: 'adaptive-autocompact',
    description: CONTEXT_TOOL_DESCRIPTION,
    inputSchema: { type: 'object', properties: { compact: { type: 'string' }, next: { type: 'string' }, autocompact: { type: 'string' }, once: { type: 'boolean' }, raise: { type: 'string' } } },
    isDeferred: false,
  })

// What only the sidebar shows is read beside the prompt, which does not wait for it.
function freshSettings($: EngineInterface) {
  void Promise.all([readCacheTtl($).catch(() => false), readKeptDays($).catch(() => false), readCompaction($).catch(() => false), readSuggestions($).catch(() => false), readUpdate($, board.cliUpdate === 'on').catch(() => false)])
    .then(changed => changed.includes(true) && $.ui.invalidate('ui.render'))
    .catch(error => report($, 'settings shown', error))
}
function freshArchives($: EngineInterface) {
  void readArchives($)
    .then(isChanged => isChanged && $.ui.invalidate('ui.render'))
    .catch(error => report($, 'archive setting', error))
}

// Each step stands alone: a failure is logged and costs only itself.
async function start($: EngineInterface, isInteractive: boolean) {
  const logged =
    <T,>(where: string, fallback: T) =>
    (error: unknown) => {
      report($, `session start: ${where}`, error)
      return fallback
    }
  const catalogLoaded = loadCatalog($).catch(logged('skills and playbooks', undefined))
  const [, , , , panes, rows, agents] = await Promise.all([
    readVersion($).catch(logged('plugin version', undefined)),
    readCacheTtl($).catch(logged('prompt cache time', false)),
    loadConfigs($)
      .catch(logged('switchboard and language', undefined))
      .then(() => {
        // The first skill listing waits for it, not the start.
        void recordsOf($).catch(error => report($, 'skill records', error))
        return (isAdaptive ? listContextTool($).catch(logged('context tool', undefined)) : Promise.resolve()).then(() => offerMemory($)).catch(logged('memory tool', undefined))
      }),
    findAgents($).catch(logged('agent files', undefined)),
    $.ui.panes().catch(logged('panes', [])),
    $.session.messages().catch(logged('messages', [])),
    $.agent.list().catch(logged('agents', [])),
    readKeptDays($).catch(logged('days kept', false)),
    readCompaction($).catch(logged('compaction settings', false)),
    readSuggestions($).catch(logged('prompt suggestions', false)),
    readRules($).catch(logged('secret masking', undefined)),
    begin($, isInteractive).catch(logged('compaction', undefined)),
    isAttended($).then(keepSpent).catch(logged('turn cost', undefined)),
    isAttended($).then(isThere => (isThere ? readyCheck($) : undefined)).catch(logged('memory check', undefined)),
    isAttended($).then(isThere => (isThere ? readyImport($) : undefined)).catch(logged('memory import', undefined)),
    $.command.register({ name: COMMAND, description: 'Open the empstack sidebar: the workflow this session is in, and every skill and playbook' }).catch(logged(COMMAND, undefined)),
    $.command.register({ name: LEGACY_COMMAND, description: `Old name of /${COMMAND}` }).catch(logged(LEGACY_COMMAND, undefined)),
    $.command.register({ name: AUTOCOMPACT, description: 'Show or set where this session alone auto-compacts', argumentHint: '[400k [once] | default]', immediate: true }).catch(logged(AUTOCOMPACT, undefined)),
    $.command.register({ name: LEGACY_AUTOCOMPACT, description: `Old name of /${AUTOCOMPACT}`, argumentHint: '[400k | default]', immediate: true }).catch(logged(LEGACY_AUTOCOMPACT, undefined)),
  ])
  freshArchives($)
  await syncBoard($).catch(logged('autocompact sync', undefined))
  if (board.cliUpdate === 'on')
    void updateCli($)
      .then(() => readUpdate($, true))
      .then(isChanged => isChanged && $.ui.invalidate('ui.render'))
      .catch(logged('cli update', undefined))
  readyAfter(
    catalogLoaded.then(() => {
      replayed($, rows, agents)
      // A pane drawn while the state above was still loading holds the empty view until it is told to draw again.
      $.ui.invalidate('ui.render')
    }),
  )
  // A reload leaves the sidebar drawn by the old module; open it again so its buttons are live.
  if (panes.some(pane => pane.id === PANE)) await open($)
  else if (board.sidebar === 'start') await openAtStart($).catch(logged('sidebar', undefined))
  $.ui.invalidate('ui.render')
}

// `isInteractive` is false for the desktop app too, whose sessions have a person.
const isAttended = async ($: EngineInterface) => !isHeadless({ mode: 'auto' }, await attendance($))

// A `claude -p` run is not the person at the desktop app: its answer is a program's to read, and a restart line would end up in it.
async function syncAttended($: EngineInterface) {
  if (await isAttended($)) await syncDesktop($, board)
}

// Nobody is there to ask in a session with no person, so its plugins load as they are.
async function whyRefused($: EngineInterface, e: Parameters<typeof keptOut>[1]) {
  try {
    return (await isAttended($)) ? await keptOut($, e) : undefined
  } catch (error) {
    return refusedUnchecked($, error as Error)
  }
}

async function newPlugins($: EngineInterface, isStart: boolean) {
  try {
    if (await isAttended($)) await lookForNew($, isStart)
  } catch (error) {
    report($, 'plugin check', error, true)
  }
}

const isMain = (e: object) => (e as { agentId?: string }).agentId === undefined

function redrawn<T>($: EngineInterface, result: T): T {
  $.ui.invalidate('ui.render')
  return result
}

async function withUse<T extends { deny?: unknown; context?: readonly string[] }>($: EngineInterface, result: T): Promise<T> {
  if (result.deny !== undefined) return result
  const lines = [isAdaptive && (await stepSize($)), await limitNote($)].filter(line => typeof line === 'string')
  return lines.length > 0 ? { ...result, context: [...(result.context ?? []), ...lines] } : result
}

// The skills and playbooks a shell command prints. Only the sidebar shows them, so a failure costs the command nothing.
async function printed($: EngineInterface, e: { tool: string; command: string }) {
  const keys = readKeys(e.tool, e, $.plugin.root)
  if (keys.length > 0) await ready
  for (const key of keys) show($, () => key, isMain(e))
}

const doneSteps = () => planItems(seen.plan).filter(step => step.status === 'completed').length

export const register: Register = (on, options) => {
  tools(on, options)
  pruning(on)

  on('prompt.attachment', async ($, e, next) => {
    const sent = await next(e)
    const text = sent.text
    if (typeof text !== 'string') return sent
    const change =
      e.type === 'skill_listing'
        ? { where: 'skill listing', work: () => pruneSkills($, text) }
        : e.type === 'mcp_instructions_delta'
          ? { where: 'MCP instructions', work: async () => holdBack(text, { session_id: await $.session.id() }, io($)) }
          : undefined
    if (!change) return sent
    const changed = await change.work().catch(error => {
      report($, change.where, error)
      return text
    })
    return changed === text ? sent : { ...sent, text: changed }
  })

  on('session.start', async ($, e, next) => {
    await Promise.all([
      link($).catch(error => report($, 'started runs', error)),
      start($, e.isInteractive).catch(error => report($, 'session start', error)),
    ])
    await restartCopies($).catch(() => undefined)
    await offered($)
    await syncAttended($).catch(error => report($, 'mcp idle', error))
    $.clock.after(0, () => newPlugins($, true))
    return next(e)
  })

  on('plugin.register', async ($, e, next) => {
    const refuse = await whyRefused($, e)
    return refuse ? { refuse } : next(e)
  }).catch(async ($, e, next) => (next.called ? next(e) : { refuse: await refusedUnchecked($, next.error) }))

  on('tool.run', { tool: 'mcp__empstack__adaptive-autocompact' }, async ($, e) =>
    isAdaptive && isMain(e)
      ? redrawn($, await request($, e as Request))
      : { deny: 'Only the main conversation compacts or moves where it auto-compacts.' },
  )

  // A fork keeps its parent's list, so the refusal above stays.
  on('tool.offer', { tool: 'mcp__empstack__adaptive-autocompact', for: 'list' }, ($, e, next) => (isMain(e) ? next(e) : { isOffered: false }))

  on('tool.offer', { tool: 'Agent', for: 'list' }, async ($, e, next) => (e.agentId !== undefined && (await lacksAgentTool($, e.agentId)) ? { isOffered: false } : next(e)))

  on('tool.run', { tool: MEMORY_TOOL }, async ($, e) => {
    // A call sent again by `resend` need not name its subject.
    const { subject, ...out } = await remember($, e)
    if (subject !== undefined) await saved($, subject).catch(error => report($, 'memory: saved', error))
    return out
  })
  on('tool.offer', { tool: MEMORY_TOOL, for: 'list' }, ($, e, next) => (isMain(e) ? next(e) : { isOffered: false }))
  // It writes nothing but the memory, and checks what it writes, so it asks for no yes, as Claude Code's own memory asks for none. An ask the person's rule or another hook made stands.
  on('tool.check', { tool: [MEMORY_TOOL, REPOSITORY_TOOL] }, async ($, e, next) => {
    const verdict = await next(e)
    return verdict.decision === 'ask' && !verdict.rule && !verdict.hook && !verdict.plugin ? { decision: 'allow', reason: e.tool === MEMORY_TOOL ? "a change to empstack's own memory" : 'a read of the repository' } : verdict
  })

  // Its report is for empstack alone.
  on('agent.report', { subagentType: 'empstack:memory-check' }, async ($, e, next) => {
    const report = await next(e)
    return (await checkReported($, e)) ? { consumed: 'empstack puts what it found into the memory' } : report
  })
  on('tool.run', { tool: REPOSITORY_TOOL }, ($, e) => repository($, e))
  on('tool.offer', { tool: REPOSITORY_TOOL, for: 'list' }, ($, e, next) => (e.subagentType === 'empstack:memory-check' ? next(e) : { isOffered: false }))

  on('tool.run', { tool: 'mcp__empstack__image' }, ($, e, next) => draw($, e, next.signal))

  for (const command of [COMMAND, LEGACY_COMMAND])
    on('command.run', { command }, async $ => {
      await reopen($).catch(() => undefined)
      return { text: labels.opened }
    })
  on('command.describe', { command: LEGACY_COMMAND }, ($, e, next) => next({ ...e, isHidden: true }))

  for (const command of [AUTOCOMPACT, LEGACY_AUTOCOMPACT])
    on('command.run', { command }, async ($, e) => redrawn($, { text: await autocompact($, e.args) }))
  on('command.describe', { command: LEGACY_AUTOCOMPACT }, ($, e, next) => next({ ...e, isHidden: true }))

  on('skill.prompt', async ($, e, next) => {
    await ready
    const key = skillKey(e.skill, $.plugin.name)
    const refusal = board.skillCheck !== 'off' && (await skillRead($, e))
    if (refusal) return { text: refusal }
    show($, () => key, isMain(e))
    if (key === `skill/${AUTOCOMPACT.slice('empstack-'.length)}`) {
      const asked = /^Asked for: (.*)$/m.exec(e.text)?.[1] ?? ''
      return redrawn($, { text: `${await autocompact($, asked)}\nTell the person in one line what is set now.` })
    }
    return next(e)
  }).catch(async ($, e, next) => {
    // The engine lets a call go on past a hook that threw or overran its time, so each hook that checks a skill refuses here.
    const isLoose = e.path && (e.source === 'userSettings' || e.source === 'projectSettings')
    const text = isLoose && !next.called && board.skillCheck !== 'off' && (await skillUnfinished($, e.skill, next.error, true))
    return text ? { text } : next(e)
  })

  // skill.prompt does not say whose call it serves, so a subagent's is stopped here.
  on('tool.call', { tool: 'Skill' }, async ($, e, next) => {
    if (!isMain(e) && skillKey(e.skill, $.plugin.name) === `skill/${AUTOCOMPACT.slice('empstack-'.length)}`)
      return { deny: 'Only the main conversation moves where it auto-compacts.' }
    const deny = board.skillCheck !== 'off' && (await skillCalled($, e.skill))
    if (deny) return { deny }
    await recordSkill($, e.skill).catch(error => report($, 'skill records', error))
    return next(e)
  }).catch(async ($, e, next) => {
    const deny = !next.called && board.skillCheck !== 'off' && (await skillUnfinished($, e.skill, next.error))
    return deny ? { deny } : next(e)
  })

  on('tool.call', { tool: ['Bash', 'PowerShell'] }, async ($, e, next) => {
    const deny = board.skillCheck !== 'off' && ((await installRun($, e)) ?? (await commandRun($, e)))
    if (deny) return { deny }
    await printed($, e).catch(() => undefined)
    return next(e)
  }).catch(async ($, e, next) => {
    const deny = !next.called && board.skillCheck !== 'off' && (await commandUnfinished($, e, next.error))
    return deny ? { deny } : next(e)
  })

  on('tool.call', { tool: ['Read'] }, async ($, e, next) => {
    const [key] = readKeys(e.tool, e, $.plugin.root)
    if (key !== undefined) await ready
    show($, () => key, isMain(e))
    const result = await next(e)
    return isMain(e) && key?.startsWith('playbook/') ? withUse($, result) : result
  })

  // The session-start note sends the model to these files, so reading them asks for no yes. A deny stays a deny.
  on('tool.check', { tool: ['Read', 'Grep', 'Glob', 'Bash', 'PowerShell'] }, async ($, e, next) => {
    const verdict = await next(e)
    if (verdict.decision !== 'ask') return verdict
    if (readsOwnSkills(e.tool, e.input, $.plugin.root)) return { decision: 'allow', reason: "a read of empstack's own skill files" }
    if (await readsMemory($, e.tool, e.input).catch(() => false)) return { decision: 'allow', reason: "a read of empstack's memory" }
    return (await readsLists($, e.tool, e.input as Record<string, any>).catch(() => false)) ? { decision: 'allow', reason: 'a read of the secret masking lists or the switchboard' } : verdict
  })
  on('tool.check', { tool: ['Edit', 'Write'] }, async ($, e, next) => {
    const verdict = await next(e)
    return verdict.decision === 'ask' && (await onlyAdds($, e.tool, e.input as Record<string, any>).catch(() => false)) ? { decision: 'allow', reason: 'adds a secret masking rule' } : verdict
  })
  on('tool.call', { tool: PLAN_TOOLS }, async ($, e, next) => {
    const result = await next(e)
    if (!isMain(e)) return result
    const done = doneSteps()
    try {
      planned(seen, e.tool, e, result)
      $.ui.invalidate('ui.render')
      void glanced($)
    } catch {}
    return doneSteps() > done ? withUse($, result) : result
  })

  pretool(
    on,
    e => {
      saw(e)
      if (e.agentId !== undefined) calledTool(seen, e.agentId, e.tool)
    },
    (e, out) => withNote(e, out, board.toolOutputFold !== 'off'),
  )
  // The engine takes one http.fetch hook without a matcher, so secret masking, the system prompt overlay and tool output fold share it.
  on('http.fetch', async ($, sent, next) => {
    let e = sent
    // Before all else, so no plugin's request, bridge or saved copy gets what the person hides.
    if (board.secretMasking !== 'off' && isModelCall(e.url, e.init))
      try {
        e = await masked($, e)
      } catch (error) {
        report($, 'secret masking', error)
        return refusal(error)
      }
    if (next.origin?.plugin !== 'engine') return next(e)
    if (isCount(e.url, e.init)) return routed($, e, next, next)
    if (!isMessages(e.url, e.init)) return next(e)
    return routed($, e, next, claudes => overlaid($, claudes, started.promptOverlay === 'on', request => folded($, request, board.toolOutputFold !== 'off', next)))
  }).catch(async ($, e, next) =>
    // Past its time a hook is skipped and the request goes out as it was.
    !next.called && isModelCall(e.url, e.init) && (await hides($)) ? refusal(new Error('it ran out of time, which a very large listed file can cause')) : next(e),
  )

  on('tool.call', { tool: [START_SESSION] }, async ($, e, next) =>
    sessionStarted($, e, await raisedStart($, e, start => (board.sessionStartsAnyTurn === 'on' ? startOnAnyTurn($, start, next as never) : next(start as never)), started.promptOverlay === 'on')),
  )

  teCommands(on)
  running(on)
  events(on)
  sidebar(on)

  on('session.end', async ($, e, next) => {
    await endRecord($)
    if (e.reason === 'clear' || e.reason === 'resume') {
      forgetRunning()
      isReplayDue = true
      endedWith = undefined
      forgetReadings()
      forgetRules()
      forgetSpent()
      forgetConversation()
      forgetWakes()
      await restarted($).catch(() => undefined)
      $.ui.invalidate('ui.render')
    }
    return next(e)
  })

  // Messages typed over a turn. One that turn ends without starts its own, with no prompt.submit of its own.
  const typedOver = new Set<string>()
  // What a prompt that another hook dropped had with it and is told only once.
  const untold: string[] = []
  on('turn.start', async ($, e, next) => {
    if (isMain(e)) {
      stirred()
      if (typedOver.delete(e.text)) {
        newTurnCopies()
        if (newTurn(seen)) $.ui.invalidate('ui.render')
      }
      startCheck($)
      startImport($)
      await turnStarted($, e.text)
    }
    return next(e)
  }).catch(($, e, next) => next(e))

  // The prompt whose skill passed, so a failure in the rest of the hook does not hold it back.
  let passed: string | undefined
  on('prompt.submit', async ($, submitted, next) => {
    passed = undefined
    const drop = board.skillCheck !== 'off' && (await skillTyped($, submitted.text))
    if (drop) return { drop }
    passed = submitted.text
    if (isMain(submitted))
      await link($)
        .then(() => recordChild($, submitted.text))
        .catch(error => report($, 'started runs', error))
    await children($).catch(() => undefined)
    const e = (isMain(submitted) && (await firstPrompt($, submitted, next.budget.ms).catch(() => undefined))) || submitted
    if (e.origin?.kind === 'task-notification') await heard($, e.text).catch(() => undefined)
    const isRewind = isMain(e) && (await isRewound($).catch(() => false))
    if (isRewind) {
      forgetRunning(true)
      forgetReadings()
      forgetConversation()
      isReplayDue = true
    }
    if (isReplayDue) await replay($, isRewind)
    if (isMain(e)) rereadFacts()
    const isAsking = isMain(e) && !e.command && e.origin?.kind !== 'task-notification' && e.text !== WAKE_PROMPT
    if (isAsking) void pickFor($, e.text, e.turnId === undefined).catch(error => void report($, 'memory: pick', error))
    // A slash command may start no turn, so the timer stays; a turn voids it as it starts.
    if (isMain(e) && isPersons(e)) spoke()
    const carried = isMain(e) ? carry($, e) : []
    if (!Array.isArray(carried)) return carried
    // A prompt delivered into the running turn (turnId) starts no turn, and a task's notice goes on with the request that started the task.
    const isMidTurn = e.turnId !== undefined
    if (isMain(e) && !isMidTurn) typedOver.clear()
    else if (isMain(e) && e.origin?.kind !== 'task-notification') typedOver.add(e.text)
    const wasActive = isMain(e) && !isMidTurn && e.origin?.kind !== 'task-notification' && e.text !== WAKE_PROMPT && newTurn(seen)
    const changed = await Promise.all([reread($).catch(() => false), readLanguages($).catch(() => false), followAll($)])
    if (changed.includes(true) || wasActive) $.ui.invalidate('ui.render')
    // The copies wait for a turn that starts.
    if (!isMidTurn) newTurnCopies()
    await registerCopies($, isMidTurn).catch(() => undefined)
    // A slash command may never reach the model, so what is told once waits for the next prompt.
    const once = isMain(e) && !e.command ? [...untold.splice(0), takeDesktopNote(), ...lateNotes(), ...memoryNews(), (await limitNote($)) ?? ''] : []
    const fitting = isAsking ? await picked($).catch(error => void report($, 'memory: pick', error)) : undefined
    // Claude Code takes the context the prompt carries into next(), not what
    // comes back, so the size is read first.
    const notes = [...carried, ...once, fitting?.note ?? '', ...(isAdaptive ? await sizeOf($, e) : [])].filter(Boolean)
    freshSettings($)
    freshArchives($)
    const out = await next(notes.length > 0 ? { ...e, context: [...(e.context ?? []), ...notes] } : e)
    if (out.drop !== undefined) {
      fitting?.undo()
      untold.push(...once.filter(Boolean))
      unsent(e)
    }
    return out
  }).catch(async ($, e, next) => {
    const drop = !next.called && passed !== e.text && board.skillCheck !== 'off' && (await typedUnfinished($, e.text))
    return drop ? { drop } : next(e)
  })

  on('turn.complete', async ($, e, next) => {
    const result = await next(e)
    if (e.agentId !== undefined) agentTurnEnded($, e.agentId, e.reason)
    await Promise.all([children($).catch(() => undefined), keepUsage($)])
    if (isMain(e)) {
      endedWith = await lastRow($).catch(() => undefined)
      if (isAdaptive) await turnEnded($, e.durationMs)
      // Before act(): a turn its compaction or its next request starts voids this timer.
      armWake($)
      await act($, e.reason === 'answer')
      void glanced($)
      $.clock.after(0, () => newPlugins($, false))
      if (isAdaptive) $.clock.after(0, () => recount($))
    }
    return result
  })

  on('session.measure', ($, e, next) => {
    if (e.changed.includes('context')) remeasured()
    else if (!e.changed.some(part => part === 'rateLimits' || part === 'promptCache')) return next(e)
    return redrawn($, next(e))
  })

  // Every compaction of the main conversation that stands gets the handoff shape after its instructions; a PreCompact hook's output would show in the /compact row. A precompute installs nothing.
  on('session.compact', async ($, e, next) => {
    const adaptive = e.trigger === 'manual' && isMain(e) ? summaryOf() : undefined
    const instructions = withShape(e.instructions || adaptive)
    const result = await next(instructions === e.instructions ? e : { ...e, instructions })
    if (result.skip === undefined && e.trigger !== 'precompute') {
      compactedAway(e.agentId)
      if (isMain(e)) {
        endedWith = undefined
        remeasured()
        forgetLimits()
        redrawn($, await compacted($))
      }
    }
    return result
  })

  on('agent.spawn', async ($, e, next) => {
    // Claude Code takes no change to a resumed run.
    const spawn = e.resume ? e : await changedSpawn($, e)
    const isBarred = !e.resume && (await startsNone($, e))
    const result = await settling(() => (e.resume ? next(e) : spawnedOn($, spawn, next)), isBarred)
    const id = result.agentId
    if (id === undefined) return result
    if (!e.resume) void pickForAgent($, id, spawn.subagentType ?? '', e.prompt).catch(error => report($, 'memory: pick', error))
    try {
      if (!e.resume || !resumed(seen, id)) spawned(seen, { id, prompt: e.prompt, description: e.description, type: spawn.subagentType, model: result.model, parent: e.parentAgentId, workflow: e.workflow?.runId })
      $.ui.invalidate('ui.render')
      turning($)
      void readAgents($)
        .then(() => $.ui.invalidate('ui.render'))
        .catch(() => undefined)
    } catch {}
    return result
  }).catch(($, e, next) => next(e))

  on('turn.step', async function* ($, e, next) {
    if (e.agentId !== undefined) met($, e.agentId)
    sawResults(e.agentId)
    const result = yield* guestStep($, e, next)
    noteCall(e.agentId, result)
    countCall(result)
    if (isMain(e)) stepped(result)
    return result
  })
  on('classic.PostModelSwitch', async ($, e, next) => {
    await named($, e.to_model).catch(error => report($, 'guest model', error))
    return next(e)
  })

  // Here, not a command hook: SubagentStart has no other empstack hook, so each spawn waited on a node process start.
  on('classic.SubagentStart', async ($, e, next) => {
    const [below, memory] = await Promise.all([next(e), memoryForAgent($, e.agent_id, e.agent_type).catch(error => void report($, 'memory: subagent', error))])
    const notes = [workerContract(e.agent_type, $.plugin.root), memory].filter(note => note !== undefined)
    return notes.length ? { ...below, additionalContext: [...(below.additionalContext ?? []), ...notes] } : below
  })
}
