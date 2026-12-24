// What this session was seen to do, and the skills and playbooks it is read against.
import type { EngineInterface } from 'claude-code'

import { PLAYBOOKS } from './lib/own-files.mjs'
import { catalogOf, unseen } from './panel'
import type { Catalog } from './panel'

export let catalog: Catalog = new Map()
export const seen = unseen()

export async function loadCatalog($: EngineInterface) {
  const root = $.plugin.root
  const [entry, folders, playbooks] = await Promise.all([
    $.fs.read(`${root}/skills/empstack/SKILL.md`),
    $.fs.list(`${root}/skills`),
    $.fs.list(`${root}/${PLAYBOOKS}`).then(files =>
      Promise.all(
        files
          .filter(f => f.kind === 'file' && f.name.endsWith('.md'))
          .map(async f => [f.name.slice(0, -'.md'.length), await $.fs.read(`${root}/${PLAYBOOKS}/${f.name}`)] as const),
      ),
    ),
  ])
  catalog = catalogOf(entry, folders.filter(f => f.kind === 'dir').map(f => f.name), new Map(playbooks))
}

// The skills and playbooks, and the conversation replayed over them. Session start
// does not wait for their 40-odd reads; the hooks that show an entry wait instead.
export let ready: Promise<void> = Promise.resolve()
export const readyAfter = (work: Promise<void>) => {
  ready = work
}
