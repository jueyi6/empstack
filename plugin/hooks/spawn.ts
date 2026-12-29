// What a subagent's spawn is changed to: the model its switch pins, a copy of its type that auto-compacts at its size, and a worker's rules.
import type { AgentSpawnInput, AgentSpawnResult, EngineInterface } from 'claude-code'

import { configDir, readOr } from './config'
import { io } from './io'
import { COPIED, agentFile } from './lib/agent-file.mjs'
import { isWorker, workerBrief } from './lib/contract.mjs'
import { under } from './lib/paths.mjs'
import { isEmpstackSession, mayStartAgents } from './lib/pretool.mjs'
import { CLAUDE_CALLS, WORKER, agentSize, guestOf, isAgentTypeName, sizeName, valueFor } from './lib/switchboard.mjs'
import type { Switchboard } from './lib/switchboard.mjs'
import type { Uncopied } from './panel'
import { board } from './switches'

// A subagent auto-compacts at its agent type's autoCompactWindow, which only lowers the size settings give it. So each size a seat names gets a copy of worker at that size,
// and each `<agent type> autocompact` line a copy of that type from its file; spawns run on the copy. Claude Code's own types have no file and keep the settings' size.
const copyName = (type: string, size: number) => `${type}-${sizeName(size)}`
// The engine dispatches a type only from the turn after it registers, so a copy registered mid-turn waits in `pending` for the next prompt.
const copies = new Set<string>()
const pending = new Set<string>()
// Copies that failed to register, by name; not retried until their size is no longer called for or the session restarts.
const refusals = new Map<string, { type: string; reason: string }>()
// Agent types the person defined (<config dir>/agents, the project's .claude/agents winning), found once per session start.
// One with an unreadable kept field is not copied, so its spawns keep the type.
type AgentFile = { name: string; path: string; unreadable: string[] }
let agentFiles = new Map<string, AgentFile>()
// The file of each type the person defined, whatever its name.
let ownFiles = new Map<string, string>()
// The person's own agent named worker: a size line names empstack's worker, so theirs is never copied.
let isWorkerNamed = false

export async function findAgents($: EngineInterface) {
  const [dir, cwd] = await Promise.all([configDir($), $.session.cwd()])
  const found = new Map<string, AgentFile>()
  const own = new Map<string, string>()
  let isNamed = false
  for (const folder of [dir && `${dir}/agents`, `${cwd}/.claude/agents`]) {
    if (!folder) continue
    const files = (await $.fs.list(folder).catch(() => [])).filter(file => file.kind === 'file' && file.name.endsWith('.md'))
    for (const file of files) {
      const path = `${folder}/${file.name}`
      const text = await readOr($, path)
      if (text === undefined) continue
      const { fields, unreadable } = agentFile(text)
      const name = typeof fields.name === 'string' && fields.name ? fields.name : file.name.slice(0, -'.md'.length)
      own.set(name.toLowerCase(), path)
      if (name.toLowerCase() === WORKER) isNamed = true
      else if (isAgentTypeName(name)) found.set(name.toLowerCase(), { name, path, unreadable })
    }
  }
  agentFiles = found
  ownFiles = own
  isWorkerNamed = isNamed
}

export const agentTypes = () => [WORKER, ...[...agentFiles.values()].map(agent => agent.name)]

// What the person's own agent file tells the type a spawn runs on, a copy of it included.
export async function ownPrompt($: EngineInterface, subagentType: string) {
  const own = `${$.plugin.name}:`
  const copied = subagentType.startsWith(own) ? /^(.+)-[\d.]+[kM]?$/.exec(subagentType.slice(own.length))?.[1] : undefined
  const path = copied === undefined ? ownFiles.get(subagentType.toLowerCase()) : agentFiles.get(copied.toLowerCase())?.path
  const text = path && (await readOr($, path))
  return text ? agentFile(text).prompt.trim() : ''
}
export const uncopied = () =>
  new Map<string, Uncopied>([
    ...(isWorkerNamed ? [[WORKER, { sameName: true }] as const] : []),
    ...[...refusals.values()].map(({ type, reason }) => [type, { refused: reason }] as const),
    ...[...agentFiles.values()].flatMap(agent => (agent.unreadable.length > 0 ? [[agent.name, { unreadable: agent.unreadable }] as const] : [])),
  ])

// The `claude -p` switch pins shell calls, which no copy serves.
function wanted($: EngineInterface, read: Switchboard) {
  return [
    ...[...read.models].flatMap(([name, seats]) => (name === CLAUDE_CALLS ? [] : [seats].flat())).flatMap(seat => (seat.autocompact ? [[WORKER, seat.autocompact] as const] : [])),
    ...read.agentAutocompact,
  ].flatMap(([type, size]) => {
    const file = type === WORKER ? { name: WORKER, path: `${$.plugin.root}/agents/${WORKER}.md`, unreadable: [] } : agentFiles.get(type)
    return file && file.unreadable.length === 0 ? [{ name: file.name, path: file.path, size, copy: copyName(file.name, size) }] : []
  })
}

// `isMidTurn` holds a copy back from spawns until the next prompt. A failed registration keeps spawns on their type, and its row says why.
export async function registerCopies($: EngineInterface, isMidTurn = false) {
  const wants = new Map(wanted($, board).map(want => [want.copy, want]))
  for (const copy of refusals.keys()) if (!wants.has(copy)) refusals.delete(copy)
  const missing = [...wants.values()].filter(want => !copies.has(want.copy) && !pending.has(want.copy) && !refusals.has(want.copy))
  await Promise.all(
    missing.map(({ name, path, size, copy }) =>
      (async () => {
        const { fields, prompt, unreadable } = agentFile(await $.fs.read(path))
        const found = agentFiles.get(name.toLowerCase())
        const type = name === WORKER ? `${$.plugin.name}:${WORKER}` : name
        if (unreadable.length > 0) {
          if (found) found.unreadable = unreadable
          return
        }
        await $.agent.register({
          ...Object.fromEntries(Object.entries(fields).filter(([key]) => COPIED.includes(key))),
          name: copy,
          description: `${type} that auto-compacts at ${sizeName(size)}. empstack picks it: spawn ${type}.`,
          prompt,
          autoCompactWindow: size,
        })
        ;(isMidTurn ? pending : copies).add(copy)
      })().catch((error: unknown) => {
        refusals.set(copy, { type: name, reason: error instanceof Error ? error.message : String(error) })
        $.ui.invalidate('ui.render')
      }),
    ),
  )
}

export function newTurnCopies() {
  for (const copy of pending) copies.add(copy)
  pending.clear()
}

// A refusal holds only until the session restarts.
export async function restartCopies($: EngineInterface) {
  refusals.clear()
  newTurnCopies()
  await registerCopies($)
}

// A workflow's agents start with no Agent call for the Agent gate to pin, so their spawn takes the pin's model here.
// Measured on Claude Code 2.1.346: a model set on the spawn holds, an effort does not.
function pinned(e: AgentSpawnInput): AgentSpawnInput {
  if (e.workflow === undefined) return e
  const { model } = valueFor(board.models, e.prompt)
  if (model === 'auto' || guestOf(model)) return e
  if (model !== 'inherit') return { ...e, model }
  const { model: _, ...rest } = e
  return rest
}

function onCopy(e: AgentSpawnInput, plugin: string): AgentSpawnInput {
  const type = e.subagentType === `${plugin}:${WORKER}` ? WORKER : e.subagentType.includes(':') ? undefined : agentFiles.get(e.subagentType.toLowerCase())?.name
  const size = type && agentSize(board, type, e.prompt)
  const copy = type && size !== undefined ? copyName(type, size) : undefined
  return copy !== undefined && copies.has(copy) ? { ...e, subagentType: `${plugin}:${copy}` } : e
}

// Transcripts known to have invoked empstack; one never stops being one.
const empstackSessions = new Set<string>()

async function isInEmpstack($: EngineInterface) {
  const { transcriptPath } = await $.session.info()
  if (empstackSessions.has(transcriptPath)) return true
  if (!(await isEmpstackSession(transcriptPath, io($)))) return false
  empstackSessions.add(transcriptPath)
  return true
}

// Running subagents whose every Agent call the gate (lib/pretool.mjs) would refuse. Their tool list goes without it: 3,600 characters a request on Claude Code 2.1.358 with the system prompt overlay on, 5,400 without.
// Settled once at the spawn, since a list that changes writes the whole cache again.
const settledSpawns = new Map<string, boolean>()
let spawning = 0
const waiting: (() => void)[] = []

// Every spawn is counted while it starts: Claude Code asks for the list of an agent it has just started before the spawn's hooks have its id.
export async function settling(run: () => Promise<AgentSpawnResult>, isBarred: boolean): Promise<AgentSpawnResult> {
  spawning++
  try {
    const result = await run()
    if (result.agentId !== undefined && !settledSpawns.has(result.agentId)) settledSpawns.set(result.agentId, isBarred)
    return result
  } finally {
    spawning--
    for (const wake of waiting.splice(0)) wake()
  }
}

const LIST_WAIT_MS = 500

export async function lacksAgentTool($: EngineInterface, agentId: string) {
  let isLate = false
  const late = settledSpawns.has(agentId) || spawning === 0 ? undefined : $.clock.sleep(LIST_WAIT_MS).then(() => (isLate = true))
  while (!settledSpawns.has(agentId) && spawning > 0 && !isLate) await Promise.race([late, new Promise<void>(resolve => waiting.push(resolve))])
  return settledSpawns.get(agentId) === true
}

// A fork reads its parent's cache, so its list stays the parent's.
export async function startsNone($: EngineInterface, e: AgentSpawnInput) {
  if (e.fork || mayStartAgents({ depth: e.parentAgentId === undefined ? 1 : 2, brief: e.prompt }, board.nestedSubagents)) return false
  // Read anew, as the gate does: a compaction that drops the empstack skill lifts it.
  return $.session.info().then(({ transcriptPath }) => isEmpstackSession(transcriptPath, io($))).then(Boolean, () => false)
}

// In an empstack session a worker's brief opens with the worker rules (lib/contract.mjs).
async function withRules($: EngineInterface, e: AgentSpawnInput): Promise<AgentSpawnInput> {
  if (!isWorker(e.subagentType) || !(await isInEmpstack($))) return e
  const folder = under($.plugin.root, 'skills', 'empstack')
  const [worker, contract] = await Promise.all([$.fs.read(under(folder, 'worker.md')), $.fs.read(under(folder, 'references', 'worker-contract.md'))])
  const prompt = workerBrief(e.subagentType, e.prompt, { folder, worker, contract })
  return prompt === undefined ? e : { ...e, prompt }
}

export async function changedSpawn($: EngineInterface, e: AgentSpawnInput) {
  const copied = onCopy(pinned(e), $.plugin.name)
  return withRules($, copied).catch(() => copied)
}
