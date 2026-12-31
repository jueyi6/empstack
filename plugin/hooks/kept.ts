// What the sidebar remembers of each conversation, in the plugin's store.
import type { EngineInterface } from 'claude-code'

const KEPT = 100
// Set anew, so the one in use is the last to go.
export async function keepFor($: EngineInterface, prefix: string, sid: string, value: unknown) {
  await $.store.delete(prefix + sid)
  await $.store.set(prefix + sid, value)
  for (const key of (await $.store.keys()).filter((key: string) => key.startsWith(prefix)).slice(0, -KEPT)) await $.store.delete(key)
}
