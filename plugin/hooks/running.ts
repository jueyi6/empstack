// What runs under this session: its subagents, the `claude -p` sessions its shell calls start, and the sessions those start.
import type { AgentInfo, EngineInterface, Register } from 'claude-code'

import { configDir, report, stateRoot } from './config'
import { io } from './io'
import { parentDir, parseRecord, recordFile, recordText, recordsDir } from './lib/child-runs.mjs'
import type { ChildRecord } from './lib/child-runs.mjs'
import { HAND_OFF, runningSessions, startedSession } from './lib/live-sessions.mjs'
import { modelCalls, runPrompt, runSession } from './lib/model-calls.mjs'
import { under } from './lib/paths.mjs'
import { HEAD, findRunTranscript, projectFolder, runTranscript, startedBy, transcriptTokens } from './lib/run-tokens.mjs'
import { answered, childRan, childrenStopped, endedTasks, keptJobs, listedEffort, listedJobs, listedUsage, measuredStart, notified, ranClaude, replay, reported, restored, sessionJobs, spawned, startedJob, unseen } from './panel'
import type { AgentStatus, Job, Listed, ListedTask, Row } from './panel'
import { catalog, seen } from './seen'

const LISTED: Record<AgentInfo['status'], AgentStatus> = {
  pending: 'running',
  running: 'running',
  waiting: 'running',
  idle: 'running',
  completed: 'completed',
  failed: 'failed',
  killed: 'stopped',
}

const outOf = (agent: AgentInfo) => (agent.usage ?? []).reduce((n, u) => n + u.output_tokens, 0)

export function replayed($: EngineInterface, messages: Awaited<ReturnType<EngineInterface['session']['messages']>>, agents: AgentInfo[], isRewind = false) {
  try {
    // Another plugin may refuse the read.
    const rows = (Array.isArray(messages) ? messages : []) as Row[]
    const listed = new Map<string, Listed>(agents.map(agent => [agent.id, { status: LISTED[agent.status], model: agent.model, effort: agent.effort?.toString(), tokens: agent.tokenCount, out: outOf(agent) }]))
    replay(seen, catalog, rows, { root: $.plugin.root, plugin: $.plugin.name, listed })
    if (!isRewind)
      void jobsFile($)
        .then(path => $.fs.read(path))
        .then(text => {
          keptJobs(seen, text)
          $.ui.invalidate('ui.render')
          watching($)
        })
        .catch(() => undefined)
    const uses = rows.flatMap(row => row.toolUses)
    void restoreAgents($, listed, isRewind ? new Set(uses.flatMap(use => [use.tool_use_id ?? '', (use.result as { runId?: string } | undefined)?.runId ?? ''])) : undefined)
      .then(() => $.ui.invalidate('ui.render'))
      .catch(error => report($, 'subagents of before', error))
    childFiles.clear()
    void link($)
      .then(() => children($))
      .catch(error => report($, 'started runs', error))
    turning($)
  } catch (error) {
    report($, 'replay', error)
  }
}

// While a subagent or a `claude -p` run runs its mark turns every half second; while a subagent runs the engine's agent
// list is read every 2 s. A subagent's first request's input, in its own transcript, is what it started with.
const SPIN = ['◜', '◝', '◞', '◟']
const START_READ = 1024 * 1024
const START_TRIES = 8
let frame = 0
let ticker: ReturnType<EngineInterface['clock']['every']> | undefined
const startTries = new Map<string, number>()
const listedOnce = new Set<string>()
let forgottenAt = 0
const isAgentRunning = () => [...seen.agents.values()].some(agent => agent.status === 'running')
const isRunning = () => isAgentRunning() || [...seen.runs.values()].some(run => run.status === 'running')

async function firstRequestOf($: EngineInterface, id: string) {
  const { transcriptPath } = await $.session.info()
  const path = `${transcriptPath.replace(/\.jsonl$/, '')}/subagents/agent-${id}.jsonl`
  const { size } = await $.fs.stat(path)
  const head = await $.fs.read(path, { offset: 0, length: Math.min(size, START_READ) })
  const usage = /"input_tokens":(\d+),"cache_creation_input_tokens":(\d+),"cache_read_input_tokens":(\d+)/.exec(head)
  return usage ? Number(usage[1]) + Number(usage[2]) + Number(usage[3]) : undefined
}

// The conversation names only the subagents it started itself. Each one, a workflow's and a subagent's own too, left a record beside its transcript.
// After a rewind those count whose call, workflow run or parent is still in the conversation.
const MOST_TOKENS = 50
async function restoreAgents($: EngineInterface, listed: Map<string, Listed>, kept: Set<string> | undefined) {
  const { transcriptPath } = await $.session.info()
  const folder = `${transcriptPath.replace(/\.jsonl$/, '')}/subagents`
  const runs = await $.fs.list(`${folder}/workflows`).catch(() => [])
  const files = (
    await Promise.all([{ dir: folder, run: undefined }, ...runs.map(({ name }) => ({ dir: `${folder}/workflows/${name}`, run: name }))].map(async ({ dir, run }) =>
      (await $.fs.list(dir).catch(() => [])).flatMap(({ name, mtimeMs }) => {
        const id = /^agent-(.+)\.meta\.json$/.exec(name)?.[1]
        return id === undefined ? [] : [{ id, run, at: mtimeMs, path: `${dir}/${name}` }]
      }),
    ))
  ).flat()
  const read = await Promise.all(files.map(async file => ({ ...file, meta: await $.fs.read(file.path).then(JSON.parse).catch(() => undefined) })))
  const known = new Set(seen.agents.keys())
  const isKept = ({ run, meta }: (typeof read)[number]) => kept === undefined || kept.has(run ?? meta.toolUseId) || known.has(meta.parentAgentId)
  const found = read.filter(({ meta }) => meta !== undefined).sort((a, b) => (a.meta.spawnDepth ?? 1) - (b.meta.spawnDepth ?? 1)).filter(file => {
    const isIn = known.has(file.id) || isKept(file)
    if (isIn) known.add(file.id)
    return isIn
  })
  for (const { id, meta } of found) {
    const mine = seen.agents.get(id)
    if (mine && meta.parentAgentId !== undefined) mine.parent = meta.parentAgentId
  }
  restored(
    seen,
    found.map(({ id, run, meta }) => ({
      id, prompt: '', description: meta.description ?? meta.agentType ?? '', type: meta.agentType ?? '', model: listed.get(id)?.model ?? meta.pickedEffortModel ?? meta.model ?? '',
      effort: meta.effort, status: listed.get(id)?.status ?? 'completed', parent: meta.parentAgentId, workflow: run,
    })),
    new Map(found.map(({ id, at }) => [id, at])),
  )
  const untold = found.filter(({ id }) => seen.agents.get(id)?.tokens === 0).sort((a, b) => b.at - a.at).slice(0, MOST_TOKENS)
  await Promise.all(untold.map(({ id }) => tokensOf($, id)))
  turning($)
}

// Tokens the engine's list does not tell, from the subagent's own transcript.
async function tokensOf($: EngineInterface, id: string) {
  const agent = seen.agents.get(id)
  if (!agent || agent.tokens > 0) return
  const { transcriptPath } = await $.session.info()
  const run = agent.workflow === undefined ? '' : `workflows/${agent.workflow}/`
  const tokens = await transcriptTokens(io($), `${transcriptPath.replace(/\.jsonl$/, '')}/subagents/${run}agent-${id}.jsonl`, true)
  if (tokens !== undefined) listedUsage(seen, id, { tokens, out: 0 })
}

// An agent the list held once and no longer holds has ended, though no report came.
export async function readAgents($: EngineInterface) {
  const list = await $.agent.list()
  const ids = new Set(list.map(agent => agent.id))
  for (const agent of seen.agents.values()) if (agent.status === 'running' && listedOnce.has(agent.id) && !ids.has(agent.id)) reported(seen, agent.id, 'completed')
  for (const agent of list) {
    // A skill that runs in a subagent starts one with no spawn to hear. One that ended before a /clear or a rewind is not of this conversation.
    if (!seen.agents.has(agent.id) && (LISTED[agent.status] === 'running' || agent.startTime >= forgottenAt))
      spawned(seen, { id: agent.id, prompt: '', description: agent.description || agent.type, type: agent.type, model: agent.model ?? '', parent: agent.parentId })
    const mine = seen.agents.get(agent.id)
    if (!mine) continue
    listedOnce.add(agent.id)
    const tokens = agent.tokenCount ?? 0
    // 0 stands for no reading yet, as when a follow-up has just started it again.
    if (tokens > 0) listedUsage(seen, agent.id, { tokens, out: outOf(agent) })
    if (agent.effort !== undefined) listedEffort(seen, agent.id, String(agent.effort))
    const status = LISTED[agent.status]
    if (mine.status === 'running' && (status === 'completed' || status === 'failed' || status === 'stopped')) reported(seen, agent.id, status)
    if (mine.status !== 'running' && tokens === 0) await tokensOf($, agent.id).catch(() => undefined)
    const tries = startTries.get(agent.id) ?? 0
    if (mine.start !== undefined || tokens === 0 || tries >= START_TRIES) continue
    startTries.set(agent.id, tries + 1)
    const start = await firstRequestOf($, agent.id).catch(() => undefined)
    if (start !== undefined) measuredStart(seen, agent.id, start)
  }
}

// A run's tokens, from its transcript in the projects folder of the session's folder: every 2 s while it runs, and once when it ends, then also in
// every projects folder, for a command that changed folder first.
const readEnded = new Set<string>()
const runHeads = new Map<string, { prompt: string; at: number }>()
async function readRuns($: EngineInterface) {
  const runs = [...seen.runs.values()].filter(run => (run.session !== undefined || run.prompt !== undefined) && !readEnded.has(run.id))
  if (runs.length === 0) return
  const [{ transcriptPath }, cwd] = await Promise.all([$.session.info(), $.session.cwd()])
  const projects = transcriptPath.split(/[\\/]/).slice(0, -2).join('/')
  for (const run of runs) {
    const ended = run.status !== 'running'
    if (ended) readEnded.add(run.id)
    // The command is left as sent, since a rewrite makes auto mode give no verdict on it: a run that names no session is found by its prompt.
    if (run.session === undefined) {
      const taken = new Set([...seen.runs.values()].flatMap(other => other.session ?? []))
      run.session = await findRunTranscript(io($), projects, cwd, run, { taken, heads: runHeads, scan: ended }).catch(() => undefined)
    }
    const path = run.transcript ?? (run.session === undefined ? undefined : await runTranscript(io($), projects, cwd, run.session, ended))
    const tokens = path === undefined ? undefined : await transcriptTokens(io($), path)
    if (tokens !== undefined) run.tokens = tokens
  }
}

// A subagent that makes a request with no row yet gets one.
export function met($: EngineInterface, id: string) {
  if (seen.agents.has(id)) return
  void readAgents($)
    .then(() => {
      $.ui.invalidate('ui.render')
      turning($)
    })
    .catch(() => undefined)
}

// The engine's agent list holds no workflow's agents, and no report comes of them: their turn's end is theirs.
export function agentTurnEnded($: EngineInterface, id: string, reason: string) {
  const agent = seen.agents.get(id)
  if (agent?.workflow === undefined || agent.status !== 'running') return
  reported(seen, id, reason === 'answer' ? 'completed' : reason === 'aborted' ? 'stopped' : 'failed')
  void tokensOf($, id)
    .catch(() => undefined)
    .then(() => $.ui.invalidate('ui.render'))
}

export function turning($: EngineInterface) {
  if (ticker || !isRunning()) return
  try {
    ticker = $.clock.every(500, () => {
      frame += 1
      void (frame % 4 === 0 ? Promise.all([isAgentRunning() ? readAgents($) : undefined, readRuns($)]) : Promise.resolve())
        .catch(() => undefined)
        .then(() => {
          if (!isRunning()) {
            ticker?.cancel()
            ticker = undefined
          }
          $.ui.invalidate('ui.render')
        })
    })
  } catch {}
}

// Sessions this session's shells start, from the records they write: see lib/child-runs.mjs. `inherited` is the folder this session's
// own parent named, read once before this session names its own. A record older than `linkedAt` with no end is of a run that an earlier process of
// this session started and that ended unseen.
let inherited: Promise<string | undefined> | undefined
let linked: string | undefined
let linkedAt = 0
let own: { path: string; record: ChildRecord & { prompt: string } } | undefined
let isRecordDue = true
const childFiles = new Map<string, number>()
let shellsRunning = 0
const shellTasks = new Set<string>()
let watcher: ReturnType<EngineInterface['clock']['every']> | undefined
function nowOf($: EngineInterface) {
  return $.clock.now().catch(() => Date.now())
}

export async function link($: EngineInterface) {
  const session = await $.session.id()
  inherited ??= $.env.get('EMPSTACK_CHILD_RECORDS').then(dir => parentDir(dir, session), () => undefined)
  await inherited
  if (linked === session) return
  const set = await $.env.set('EMPSTACK_CHILD_RECORDS', recordsDir(await stateRoot($), session))
  if ('deny' in set) return
  linked = session
  linkedAt = await nowOf($)
  childFiles.clear()
}

export async function recordChild($: EngineInterface, prompt: string) {
  if (!isRecordDue) return
  isRecordDue = false
  const dir = await inherited
  if (dir === undefined) return
  const [session, { transcriptPath }, cwd, model, start] = await Promise.all([$.session.id(), $.session.info(), $.session.cwd(), $.session.model().catch(() => undefined), nowOf($)])
  own = { path: recordFile(dir, session), record: { session, transcript: transcriptPath, cwd, model, prompt, start } }
  await $.fs.write(own.path, recordText(own.record))
}

async function readChildren($: EngineInterface) {
  if (linked === undefined) return false
  const dir = recordsDir(await stateRoot($), linked)
  const records: ChildRecord[] = []
  for (const { name, mtimeMs } of await $.fs.list(dir).catch(() => [])) {
    if (!name.endsWith('.json') || childFiles.get(name) === mtimeMs) continue
    // One half written is read again next time.
    const record = parseRecord(await $.fs.read(under(dir, name)).catch(() => ''))
    if (record === undefined) continue
    childFiles.set(name, mtimeMs)
    if (record.end === undefined && record.start < linkedAt && !live.has(record.session)) record.end = record.transcript ? await $.fs.stat(record.transcript).then(({ mtimeMs }) => mtimeMs, () => undefined) : undefined
    records.push(record)
  }
  // A call whose command gives no prompt takes the first of them.
  let isChanged = false
  for (const record of records.sort((a, b) => a.start - b.start)) isChanged = childRan(seen, record) || isChanged
  return isChanged
}

// What else runs beside the session. Kept in a file, for a session opened again.
async function jobsFile($: EngineInterface) {
  return under(recordsDir(await stateRoot($), await $.session.id()), 'background')
}
let saving = Promise.resolve()
function changedJobs($: EngineInterface) {
  $.ui.invalidate('ui.render')
  watching($)
  saving = saving
    .then(async () => $.fs.write(await jobsFile($), JSON.stringify([...seen.jobs.values()])))
    .catch(error => report($, 'background work', error))
}

function jobStarted($: EngineInterface, job: Omit<Job, 'start' | 'status'>) {
  void nowOf($)
    .then(start => {
      // Its end may have been told already.
      if (seen.jobs.has(job.id)) return
      startedJob(seen, { ...job, start })
      changedJobs($)
    })
    .catch(() => undefined)
}

// `out` as it came: the answer of a call that starts a session.
export function sessionStarted<T extends object>($: EngineInterface, e: object, out: T): T {
  const session = startedSession(out)
  if (session) jobStarted($, { id: session.id, kind: 'session', label: (e as { title?: string }).title || session.title })
  return out
}

export async function turnTasks($: EngineInterface, tasks: readonly ListedTask[] | undefined) {
  if (tasks === undefined) return
  for (const task of shellTasks) if (!tasks.some(({ id }) => id === task)) shellTasks.delete(task)
  if (listedJobs(seen, tasks, await nowOf($))) changedJobs($)
}

const sessionFiles = new Map<string, { at: number; text: string }>()
let live = new Set<string>()
async function readSessions($: EngineInterface) {
  const hasNested = [...seen.jobs.values()].some(job => job.kind === 'session')
  if (!hasNested && !isShellRunning() && recorded.size === 0) return
  const sessions = await runningSessions(io($), await configDir($), sessionFiles)
  if (sessions === undefined) return
  live = new Set(sessions.map(({ session }) => session))
  if (hasNested && sessionJobs(seen, new Set(sessions.filter(({ isBusy }) => isBusy).flatMap(({ host }) => host ?? [])), await nowOf($))) changedJobs($)
  if (linked === undefined) return
  const projects = await projectsOf($)
  for (const { session, cwd } of sessions) if (cwd !== undefined) await recordOther($, session, `${projects}/${projectFolder(cwd)}/${session}.jsonl`)
  await endOthers($)
}

// A session this one's shell started without empstack (its plugins off, another setup) writes no record, so this session writes it. Claude Code names
// the session a transcript was started from in its first lines.
const looked = new Set<string>()
const recorded = new Map<string, ChildRecord & { prompt: string; transcript: string }>()
async function projectsOf($: EngineInterface) {
  const { transcriptPath } = await $.session.info()
  return transcriptPath.split(/[\\/]/).slice(0, -2).join('/')
}
async function recordOther($: EngineInterface, session: string, transcript: string) {
  if (linked === undefined || session === linked || looked.has(session)) return
  const head = await $.fs.read(transcript, { offset: 0, length: HEAD }).catch(() => undefined)
  const started = head === undefined ? undefined : startedBy(head)
  // Not written yet: looked at again next time.
  if (started === undefined) return
  looked.add(session)
  if (!started.parents.includes(linked)) return
  const path = recordFile(recordsDir(await stateRoot($), linked), session)
  if (await $.fs.exists(path)) return
  const record = { session, transcript, prompt: started.prompt, start: started.at, model: started.model }
  recorded.set(session, record)
  await $.fs.write(path, recordText(record))
}
async function endOthers($: EngineInterface) {
  for (const [session, record] of recorded) {
    if (live.has(session) || linked === undefined) continue
    recorded.delete(session)
    const head = await $.fs.read(record.transcript, { offset: 0, length: HEAD }).catch(() => '')
    const end = await $.fs.stat(record.transcript).then(({ mtimeMs }) => mtimeMs, () => nowOf($))
    await $.fs.write(recordFile(recordsDir(await stateRoot($), linked), session), recordText({ ...record, model: startedBy(head)?.model, end }))
  }
}
// A run that came and went between two looks at the running sessions left its transcript, in the folder of this session's own.
const QUICKEST_RUN = 1500
async function recordMissed($: EngineInterface, since: number) {
  if (linked === undefined || (await nowOf($)) - since < QUICKEST_RUN) return
  const folder = `${await projectsOf($)}/${projectFolder(await $.session.cwd())}`
  for (const { name, mtimeMs } of await $.fs.list(folder).catch(() => []))
    if (name.endsWith('.jsonl') && mtimeMs >= since) await recordOther($, name.slice(0, -'.jsonl'.length), `${folder}/${name}`)
  // One that started since the last look at the running sessions still runs.
  await readSessions($).catch(() => undefined)
  await endOthers($)
}

// While a shell call or a shell task runs, the folder is read every 2 s; once none does, a child with no end has stopped.
const isShellRunning = () => shellsRunning > 0 || shellTasks.size > 0
const isJobRunning = () => [...seen.jobs.values()].some(job => job.status === 'running')
const isWatching = () => isShellRunning() || isJobRunning()
export async function children($: EngineInterface) {
  await readSessions($).catch(() => undefined)
  const isRead = await readChildren($).catch(() => false)
  const isStopped = !isShellRunning() && childrenStopped(seen, await nowOf($))
  if (isRead || isStopped) {
    await readRuns($).catch(() => undefined)
    $.ui.invalidate('ui.render')
    turning($)
  }
  if (!isWatching()) {
    watcher?.cancel()
    watcher = undefined
  }
}

function watching($: EngineInterface) {
  if (watcher || !isWatching()) return
  try {
    let ticks = 0
    watcher = $.clock.every(2000, () => {
      // A command can run for hours, so its time taken is redrawn every 10 s.
      if (++ticks % 5 === 0 && isJobRunning()) $.ui.invalidate('ui.render')
      void children($).catch(() => undefined)
    })
  } catch {}
}

// A background task's notification ends the run that started it.
export async function heard($: EngineInterface, text: string) {
  if (!text.includes('<task-notification>')) return
  for (const { task } of endedTasks(text)) if (task !== undefined) shellTasks.delete(task)
  await children($)
  const jobs = JSON.stringify([...seen.jobs.values()])
  const at = await $.clock.now().catch(() => Date.now())
  if (!notified(seen, text, at)) return
  if (jobs !== JSON.stringify([...seen.jobs.values()])) changedJobs($)
  await readRuns($).catch(() => undefined)
  $.ui.invalidate('ui.render')
}

const textOfRow = (content: unknown) =>
  typeof content === 'string' ? content : Array.isArray(content) ? content.map(block => (typeof block?.text === 'string' ? block.text : '')).join('\n') : ''

const claudeCalls = (tool: string, command: unknown) => {
  try {
    return modelCalls(tool, command)
  } catch {
    return []
  }
}

const promptOf = (tool: string, command: unknown) => {
  try {
    return runPrompt(tool, command)
  } catch {}
}
const sessionOf = (tool: string, command: unknown) => {
  try {
    return runSession(tool, command)
  } catch {}
}

export const spinner = () => SPIN[frame % SPIN.length]

// A /clear or a resume starts over with nothing seen.
export function forgetRunning(isRewind = false) {
  forgottenAt = Date.now()
  // A rewind takes back no work that runs.
  Object.assign(seen, unseen(), isRewind && { jobs: seen.jobs })
  if (!isRewind) recorded.clear()
  shellTasks.clear()
  childFiles.clear()
}

// The record of this session, for the one that started it, gets its end.
export async function endRecord($: EngineInterface) {
  if (!own) return
  const record = { ...own.record, end: await nowOf($) }
  await $.fs.write(own.path, recordText(record)).catch(error => report($, 'started runs', error))
  own = undefined
}

export const register = (on: Parameters<Register>[0]) => {
  // A task TaskStop ends sends no notification (2.1.353).
  on('tool.run', { tool: ['TaskStop'] }, async ($, e, next) => {
    const out = await next(e)
    const task = e.task_id ?? e.shell_id
    if (task !== undefined && out.deny === undefined && !out.isError)
      await heard($, `<task-notification><task-id>${task}</task-id><status>killed</status></task-notification>`).catch(() => undefined)
    return out
  })

  on('tool.run', { tool: ['Monitor', 'Workflow'] }, async ($, e, next) => {
    const out = await next(e)
    const { taskId, workflowName, summary } = (out.result ?? {}) as Record<string, unknown>
    if (typeof taskId === 'string') {
      const { description } = e as { description?: string }
      jobStarted($, { id: taskId, kind: e.tool === 'Monitor' ? 'monitor' : 'workflow', label: String(description || workflowName || summary || ''), toolUse: e.tool_use_id })
    }
    return out
  })

  on('tool.call', { tool: [HAND_OFF] }, async ($, e, next) => sessionStarted($, e, await next(e)))

  // A shell call that starts `claude` is a row from when it runs to its answer or, sent to the background, to its task's notification.
  // Any shell call or task may start a session that runs no `claude` its command names, as a script does: its record makes it a row.
  on('tool.run', { tool: ['Bash', 'PowerShell'] }, async ($, e, next) => {
    const id = e.tool_use_id
    const calls = id === undefined ? [] : claudeCalls(e.tool, e.command)
    const isClaude = id !== undefined && calls.length > 0
    const now = () => $.clock.now().catch(() => Date.now())
    // Bookkeeping that throws must not cost the call: before `next` the engine would skip this hook, after it the call would read as refused.
    const noted = (change: () => void) => {
      try {
        change()
        $.ui.invalidate('ui.render')
      } catch {}
    }
    if (isClaude) {
      const start = await now()
      noted(() => ranClaude(seen, { id, calls, description: e.description ?? '', start, session: sessionOf(e.tool, e.command), prompt: promptOf(e.tool, e.command) }))
      turning($)
    }
    shellsRunning += 1
    const shellStart = await now()
    watching($)
    // Only the sidebar shows this, so the call does not wait for it.
    const ended = async (out: Parameters<typeof answered>[2]) => {
      shellsRunning -= 1
      const at = isClaude ? await now() : 0
      await recordMissed($, shellStart).catch(() => undefined)
      await children($).catch(() => undefined)
      if (!isClaude) return
      noted(() => answered(seen, id, out, at))
      await readRuns($).then(() => $.ui.invalidate('ui.render')).catch(() => undefined)
    }
    let out: Awaited<ReturnType<typeof next>>
    try {
      out = await next(e)
    } catch (error) {
      void ended({ isError: true })
      throw error
    }
    const task = (out.result as { backgroundTaskId?: unknown } | undefined)?.backgroundTaskId
    if (typeof task === 'string') {
      shellTasks.add(task)
      if (!isClaude) jobStarted($, { id: task, kind: 'command', label: e.description || e.command, toolUse: id })
    }
    void ended(out)
    return out
  })

  // The queue holds a task's notification from the moment the task ends, a subagent's too; a prompt carries it only once the call running then ends.
  on('session.append', { door: 'queue' }, async ($, e, next) => {
    await heard($, textOfRow(e.message.content)).catch(() => undefined)
    return next(e)
  })

  on('agent.report', async ($, e, next) => {
    reported(seen, e.agentId, e.status)
    $.ui.invalidate('ui.render')
    const result = await next(e)
    // For the sidebar's last numbers alone, so the report does not wait.
    void readAgents($)
      .then(() => $.ui.invalidate('ui.render'))
      .catch(() => undefined)
    return result
  })
}
