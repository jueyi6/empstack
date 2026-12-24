// Each check's answer. One that fails is reported, which tells the person once, and answers nothing.
export const runChecks = (checks, where, input, io) =>
  Promise.all(Object.entries(checks).map(([name, check]) => check(input, io).catch((error) => void io.report(`${where} ${name}`, error, true))));

export function merge(results) {
  const merged = {};
  const contexts = [];
  const notices = [];
  for (const r of results) {
    if (!r) continue;
    if (r.context) contexts.push(r.context);
    if (r.deny && merged.deny === undefined) merged.deny = r.deny;
    if (r.updatedInput && merged.updatedInput === undefined) merged.updatedInput = r.updatedInput;
    if (r.toolOutput && merged.toolOutput === undefined) merged.toolOutput = r.toolOutput;
    if (r.notice) notices.push(r.notice);
  }
  if (contexts.length) merged.context = contexts.join("\n\n");
  if (notices.length) merged.notice = notices.join("\n");
  return merged;
}
