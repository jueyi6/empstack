// `secret masking`: what the person listed in secret-masking.txt goes out of no request.
import type { EngineInterface, ToolCallInput } from 'claude-code'

import { placesOf, report, secretsFile, switchesFile, textOf } from './config'
import { bytesFrom, fromBase64 } from './io'
import { textsIn } from './lib/file-text.mjs'
import { under } from './lib/paths.mjs'
import { RULES_NAME, TEMPLATE, dropped, guard, masker, parseRules, wholeOf } from './lib/secret-masking.mjs'
import type { Rules } from './lib/secret-masking.mjs'
import { parseSwitches } from './lib/switchboard.mjs'
import type { Fetch } from './tool-output-fold'

let made: ReturnType<typeof masker> | undefined
function maskerOf($: EngineInterface) {
  made ??= masker({
    stat: path => $.fs.stat(path),
    read: (path, size) => bytesFrom($, path, 0, size),
    list: path => $.fs.list(path),
  })
  return made
}

// The folder the session started in: a `cd` takes no rule away.
let root: string | undefined
async function rootOf($: EngineInterface): Promise<string> {
  const folder = root ?? (await $.session.cwd())
  root = folder
  return folder
}

async function rulesFiles($: EngineInterface) {
  // A session that cannot say its folder has no project rules, which stops nobody else's requests.
  const [own, folder] = await Promise.all([secretsFile($), rootOf($).catch(() => undefined)])
  return [own, folder && under(folder, '.claude', RULES_NAME)].filter((path): path is string => Boolean(path))
}

const told = new Set<string>()
function tell($: EngineInterface, trouble: string) {
  if (told.has(trouble)) return
  told.add(trouble)
  $.ui.toast(`empstack secret masking: ${trouble}`)
}

let count = 0
// For the sidebar.
export const ruleCount = () => count
let last: Rules | undefined
// Each list as last read.
const lists = new Map<string, string>()

// The lists known to be gone or not, kept by conversation: the desktop app ends an idle session's process, and a worker that failed is replaced, and neither successor has read the list.
const lost = new Map<string, boolean>()
async function lostKey($: EngineInterface, path: string) {
  return `masking-list-gone/${await $.session.id()}/${path}`
}

// A list's text, as whatever program saved it: PowerShell 5.1 writes UTF-16. undefined and null as `textOf` has them.
async function written($: EngineInterface, path: string) {
  const text = await textOf($, path)
  if (!text || !/[\0\uFFFD]/.test(text)) return text
  try {
    const { base64 } = await $.fs.read(path, { as: 'bytes' })
    return textsIn(fromBase64(base64)).texts.at(-1) ?? null
  } catch (error) {
    report($, `read ${path}`, error)
    return null
  }
}

// The person's own rules and the project's. A file that cannot be read keeps the rules read last. So does one that is gone: a `git stash` or an agent's `rm` takes it away as well as the person, who can empty it.
export async function readRules($: EngineInterface): Promise<Rules> {
  try {
    const texts = await Promise.all(
      (await rulesFiles($)).map(async path => {
        const text = await written($, path)
        if (text === null) throw new Error(`${path} cannot be read`)
        const before = parseRules(lists.get(path)).lines
        if (text !== undefined) {
          const now = new Set(parseRules(text).lines)
          const gone = before.filter(line => !now.has(line)).length
          if (gone) $.ui.toast(`empstack secret masking: ${gone} ${gone > 1 ? 'rules are' : 'rule is'} no longer in ${path}, so what ${gone > 1 ? 'they' : 'it'} hid shows again`)
          lists.set(path, text)
          if (lost.delete(path)) await $.store.delete(await lostKey($, path)).catch(() => undefined)
        } else if (before.length) {
          tell($, `${path} is gone, so its rules hold until this session ends. To drop them now, make the file again, empty`)
          if (!lost.has(path)) await $.store.set(await lostKey($, path), true).then(() => lost.set(path, true), error => report($, 'secret masking: list', error))
        } else if (!lists.has(path)) {
          if (!lost.has(path)) lost.set(path, (await $.store.get(await lostKey($, path)).catch(() => undefined)) === true)
          if (lost.get(path)) throw new Error(`${path} is gone and what it hid is not known any more: make the file again, empty if nothing is to be hidden`)
        }
        return lists.get(path)
      }),
    )
    // Each file apart, as either may start with a byte order mark.
    last = parseRules(texts.flatMap(text => parseRules(text).lines).join('\n'))
  } catch (error) {
    if (last === undefined) throw error
    report($, 'secret masking: rules', error, true)
  }
  if (last.count !== count) {
    count = last.count
    $.ui.invalidate('ui.render')
  }
  return last
}

// A list as it holds now: one that is gone, as last read.
async function listText($: EngineInterface, path: string) {
  const text = await written($, path)
  return text === undefined ? lists.get(path) : text
}

export function saw($: EngineInterface, e: ToolCallInput) {
  maskerOf($).saw(e)
}


// The request with every value the rules name hidden. One that cannot be checked goes nowhere: sent as it is, it could carry what the person hides.
export async function masked($: EngineInterface, e: Fetch): Promise<Fetch> {
  const rules = await readRules($)
  if (!rules.count) return e
  const { home, isWindows } = await placesOf($)
  const body = await maskerOf($).mask(JSON.parse(e.init!.body as string), rules, { root: await rootOf($), home, isWindows })
  for (const trouble of maskerOf($).troubles()) tell($, trouble)
  return body === undefined ? e : { ...e, init: { ...e.init, body: JSON.stringify(body) } as Fetch['init'] }
}

// Whether anything is to be hidden, read anew: a `.catch` runs in a worker that has loaded nothing.
export async function hides($: EngineInterface): Promise<boolean> {
  try {
    const path = await switchesFile($)
    const { secretMasking } = parseSwitches((path && (await textOf($, path))) || '')
    return secretMasking !== 'off' && (await readRules($)).count > 0
  } catch {
    return true
  }
}

export const refusal = (error: unknown) => ({
  value: {
    status: 400,
    ok: false,
    headers: { 'content-type': 'application/json' },
    text: JSON.stringify({ type: 'error', error: { type: 'invalid_request_error', message: `empstack held this request back: secret masking failed (${(error as Error)?.message ?? error}). "secret masking: off" in the sidebar sends it as it is.` } }),
  },
})

async function listsOf($: EngineInterface) {
  const [{ home, isWindows }, files, root] = await Promise.all([placesOf($), rulesFiles($), rootOf($).catch(() => '/')])
  return { rulesFiles: files, whole: (path: string) => wholeOf(path, { root, home, isWindows }) }
}

export async function guarded($: EngineInterface, e: ToolCallInput) {
  const rules = await readRules($)
  if (!rules.count) return undefined
  const ask = async (what: string) => {
    const [yes, no] = ['Stop hiding', 'Keep hiding']
    return (await $.ui.ask(`Claude wants to stop hiding ${what} from itself. Allow it?`, { header: 'Masking', options: [no, yes] }).catch(() => undefined)) === yes
  }
  const { tool, ...tool_input } = e
  const [lists, switches] = await Promise.all([listsOf($), switchesFile($)])
  return guard({ tool_name: tool, tool_input }, { ...lists, switchesFile: switches, rules }, { read: path => listText($, path), ask })
}

// Whether a call only adds rules to one of the two lists that count, which the agent may do without a yes. They are under .claude, where Claude Code asks for every edit.
export async function onlyAdds($: EngineInterface, tool: string, input: Record<string, any>) {
  const lists = await listsOf($)
  const path = lists.whole(String(input.file_path ?? '')).toLowerCase()
  if (!lists.rulesFiles.some(file => lists.whole(file).toLowerCase() === path)) return false
  return (await dropped({ tool_name: tool, tool_input: input }, lists, file => listText($, file)))?.length === 0
}

// Whether a read is of a list or the switchboard, which the skill sends the agent to before it adds a rule.
export async function readsLists($: EngineInterface, tool: string, input: Record<string, any>) {
  if (tool !== 'Read') return false
  const [lists, switches] = await Promise.all([listsOf($), switchesFile($)])
  const path = lists.whole(String(input.file_path ?? '')).toLowerCase()
  return [...lists.rulesFiles, switches].some(file => file !== undefined && lists.whole(file).toLowerCase() === path)
}

// Opens the person's own list in their editor, made from the template the first time.
export async function openRules($: EngineInterface, language: keyof typeof TEMPLATE) {
  const path = await secretsFile($)
  if (path === undefined) throw new Error('no config folder')
  if (!(await $.fs.exists(path))) await $.fs.write(path, TEMPLATE[language])
  const { platform } = await $.session.info()
  const argv = platform === 'windows' ? ['explorer.exe', path.replace(/\//g, '\\')] : platform === 'macos' ? ['open', '-t', path] : ['xdg-open', path]
  $.ui.toast(path)
  await $.process.run(argv, { timeoutMs: 10_000 })
}
