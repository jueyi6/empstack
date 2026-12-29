// Gemini on the person's own Google plan: a subagent of the type `empstack:gemini` hands its task to Google's Antigravity CLI (agy-bridge.mjs), which Google's
// terms allow as a subagent and not as the model of a conversation. What agy wants to do goes by Claude Code's own rules, and to the person where those ask.
import type { EngineInterface } from 'claude-code'

import { placesOf, report, stateRoot } from './config'
import { failed, fresh, lost } from './guest-models'
import { type Child, NO_NODE, heldBack, linesOf, messageOf, nodeHere, offerGemini, placeOf } from './guests'
import { replace } from './io'
import { findAgy, stepCalls, stepText } from './lib/agy.mjs'
import type { GptLimit } from './panel'
import { board, labels } from './switches'

export const PLAN = 'antigravity'
const ENDING = `-${PLAN}`
const DEFAULT_MODEL = 'gemini-helium'

export const plan: { isOn: boolean; isAsking: boolean; isMissing: boolean; limits: readonly GptLimit[] } = { isOn: false, isAsking: false, isMissing: false, limits: [] }

// What is kept: `isOn` as the person left it, or when a CLI that was not signed in was last asked.
type Kept = { isOn?: boolean; at?: number }
async function fileOf($: EngineInterface) {
  return `${await stateRoot($)}/antigravity.json`
}
async function read($: EngineInterface): Promise<Kept> {
  try {
    return JSON.parse(await $.fs.read(await fileOf($)))
  } catch {
    return {}
  }
}
async function keep($: EngineInterface, kept: Kept) {
  await replace($, await fileOf($), JSON.stringify(kept))
}

export async function agyHere($: EngineInterface) {
  const program = await findAgy({
    ...(await placeOf($)),
    home: (await placesOf($)).home,
    localAppData: await $.env.get('LOCALAPPDATA'),
    own: `${await stateRoot($)}/agy`,
  })
  plan.isMissing = program === undefined
  return program
}

async function turned($: EngineInterface, isOn: boolean) {
  if (plan.isOn === isOn) return
  plan.isOn = isOn
  if (!isOn) {
    plan.limits = []
    await stop($)
  }
  await offerGemini($)
  $.ui.invalidate('ui.render')
}

// A CLI the person signed in to themselves is used with no press. One that is not signed in is asked again after an hour.
const ASKS_AGAIN_MS = 3_600_000
export async function planOffered($: EngineInterface) {
  const { isOn, at } = await read($)
  const program = await agyHere($)
  if (isOn !== undefined || program === undefined) return turned($, isOn === true && program !== undefined)
  const now = await $.clock.now()
  if (now - (at ?? 0) < ASKS_AGAIN_MS) return
  // Beside the session, whose start would wait for it.
  void signedInTo($, program, now).catch(error => report($, PLAN, error))
}
async function signedInTo($: EngineInterface, program: string, now: number) {
  const isSignedIn = await $.process.run([program, 'login', '--status'], { timeoutMs: 20_000 }).then(({ exitCode }) => exitCode === 0, () => false)
  // The person can have pressed Connect or Disconnect meanwhile.
  const since = await read($)
  if (since.isOn === undefined) {
    await keep($, isSignedIn ? { isOn: true } : { at: now })
    if (isSignedIn) fresh.add(PLAN)
  }
  await turned($, since.isOn ?? isSignedIn)
}

// Another session can connect or disconnect it.
export async function planFollowed($: EngineInterface) {
  const { isOn = false } = await read($)
  await turned($, isOn && (plan.isOn || (await agyHere($)) !== undefined))
}

export async function planJoined($: EngineInterface): Promise<string | undefined> {
  if ((await agyHere($)) === undefined) return 'the Antigravity CLI is not installed'
  await stop($)
  lost.delete(PLAN)
  await keep($, { isOn: true })
  await turned($, true)
  return undefined
}

export async function planParted($: EngineInterface) {
  await keep($, { isOn: false })
  await turned($, false)
}

type Bridge = { port: number; token: string; reason?: undefined }
type Step = { name: string; kind?: string; title?: string; args?: Record<string, unknown> }
type Ask = { id: number; cwd: string; step: Step }
type Told = Bridge | { reason: string } | { ask: Ask } | { unask: number } | { limits: GptLimit[] } | { lost: string | null }

let child: Child | undefined
let running: Promise<Bridge | { reason: string }> | undefined
// A start that a stop overtakes ends what it opened.
let stops = 0
async function stop($: EngineInterface) {
  stops++
  const token = child
  child = running = undefined
  if (token !== undefined) await $.process.close({ token }).catch(() => undefined)
}

// One question at a time: a dialog over another would hide it. One whose task has ended keeps none waiting.
let lastQuestion: Promise<unknown> = Promise.resolve()
type Wait = { isOver: boolean; over: Promise<undefined>; end: () => void }
function waiting(): Wait {
  const wait: Wait = { isOver: false, over: Promise.resolve(undefined), end: () => undefined }
  wait.over = new Promise(resolve => {
    wait.end = () => {
      wait.isOver = true
      resolve(undefined)
    }
  })
  return wait
}
async function asks($: EngineInterface, question: string, wait: Wait): Promise<boolean> {
  if (wait.isOver) return false
  // Rejects where nobody can be asked.
  const said = $.ui.ask(question, { header: 'Gemini', options: [labels.stepAllow, labels.stepDeny] }).catch(() => undefined)
  return (await Promise.race([said, wait.over])) === labels.stepAllow
}

// Whether agy may take a step: what Claude Code's rules and mode say of the same call, else the person's word. PreToolUse hooks of the person's settings are
// not run by `$.tool.check`.
async function mayDo($: EngineInterface, { step, cwd }: Ask, wait: Wait): Promise<boolean> {
  const windows = (await $.session.info()).platform === 'windows'
  const from = await $.session.cwd()
  const calls = stepCalls(step, { windows, cwd, from, home: (await placesOf($)).home })
  const verdicts = await Promise.all(calls.map(call => $.tool.check(call).then(({ decision }) => decision, () => 'ask' as const)))
  if (verdicts.includes('deny')) return false
  if (verdicts.length > 0 && verdicts.every(verdict => verdict === 'allow')) return true
  const what = step.kind === 'repository' ? stepText(step) : `${step.name}${cwd === from ? '' : ` (${cwd})`}: ${stepText(step)}`
  const label = step.kind === 'repository' ? labels.geminiStarts : labels.geminiAsks
  const answer = lastQuestion.then(() => asks($, label.replace('{step}', () => what), wait))
  lastQuestion = answer.catch(() => undefined)
  return answer
}

async function started($: EngineInterface): Promise<Bridge | { reason: string }> {
  const at = stops
  const [program, node, folder] = [await agyHere($), await nodeHere($), await stateRoot($)]
  if (program === undefined) return { reason: 'the Antigravity CLI is not installed' }
  if (node === undefined) return { reason: NO_NODE }
  const { token } = await $.process.open({ argv: [node, `${$.plugin.root}/hooks/agy-bridge.mjs`, program, folder] })
  if (at !== stops) {
    await $.process.close({ token }).catch(() => undefined)
    return { reason: 'the Google plan was disconnected meanwhile' }
  }
  child = token
  const lines = linesOf<Told>($, token)
  const { value: first } = await lines.next()
  if (first === undefined || !('port' in first)) return { reason: first && 'reason' in first ? first.reason : "empstack's Antigravity bridge did not start" }
  const open = new Map<number, Wait>()
  void (async () => {
    for await (const told of lines) {
      if ('unask' in told) {
        open.get(told.unask)?.end()
        continue
      }
      if ('ask' in told) {
        const { id } = told.ask
        const wait = waiting()
        open.set(id, wait)
        void mayDo($, told.ask, wait)
          .catch(() => false)
          .then(isAllowed => (open.delete(id), wait.isOver ? undefined : $.process.send({ token, text: `${JSON.stringify({ id, isAllowed })}\n` })))
          .catch(() => undefined)
        continue
      }
      if ('limits' in told) plan.limits = told.limits
      else if ('lost' in told) {
        if (told.lost === null) lost.delete(PLAN)
        else lost.set(PLAN, told.lost)
      }
      $.ui.invalidate('ui.render')
    }
  })()
    .catch(() => undefined)
    .then(() => {
      for (const wait of open.values()) wait.end()
      if (child === token) child = running = undefined
    })
  failed.delete(PLAN)
  return first
}

// `wanted` is `gemini` or one of its models.
export const planModel = (wanted: string) => `${wanted === 'gemini' ? (board.guestModel.gemini ?? DEFAULT_MODEL) : wanted}${ENDING}`
export const isPlanModel = (model: string) => model.endsWith(ENDING)

export async function planBridge($: EngineInterface, { model, id, isMain }: { model: string; id: string; isMain: boolean }) {
  // Google's terms forbid it as the model of a conversation.
  if (isMain) return { reason: 'a Google plan runs Gemini only as a subagent' }
  const held = await heldBack($)
  if (held !== undefined) return { reason: held }
  await planFollowed($)
  if (!plan.isOn) return { reason: `your Google plan is not connected (press Connect beside ${labels.geminiPlan} in empstack's sidebar)` }
  const mine = (running ??= started($).catch(error => ({ reason: messageOf(error) })))
  const found = await mine
  if (found.reason !== undefined) {
    if (running === mine) running = undefined
    return found
  }
  // A worktree of its own, or where it was started or resumed.
  const cwd = (await $.agent.list()).find(agent => agent.id === id)?.cwd
  if (cwd === undefined) return { reason: "the folder this subagent works in is not known" }
  if (fresh.delete(PLAN)) $.ui.invalidate('ui.render')
  return { ...found, adds: { empstack: { cwd, model: model.slice(0, -ENDING.length), atOnce: Number(board.geminiAtOnce) } } }
}
