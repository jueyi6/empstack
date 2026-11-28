// Preloaded with --import: guard.mjs then gets a compact handler whose SessionStart throws.
import { register } from "node:module";
import { isMainThread } from "node:worker_threads";

if (isMainThread) register(import.meta.url);

export async function resolve(specifier, context, next) {
  if (specifier.endsWith("/handlers/compact.mjs"))
    return { url: "data:text/javascript,export function SessionStart() { throw new Error('compact failed') }", shortCircuit: true };
  return next(specifier, context);
}
