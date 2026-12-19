// Auto mode quotes the settings' deny rules to the model under this heading, tool pruning's own among them, which names
// every pruned tool again: 293 rules cost 5,964 prompt tokens (Claude Code 2.1.353, Sonnet 5.5).
export const TITLE = "## Auto mode rules\n";
const SECTION = /(^|<system-reminder>\n)## Auto mode rules\n[\s\S]*?(?=\n<\/system-reminder>|$)/g;
const DENIED = "Denied tool calls, as tool or tool(pattern):";
const MORE = /^Rules not shown here for length, and still in force: (\d+)\.$/;

function shorter(section, own) {
  let cut = 0;
  const parts = section.split("\n\n").map((part) => {
    if (!part.startsWith(`${DENIED}\n`)) return part;
    const rules = part.split("\n").slice(1);
    const kept = rules.filter((rule) => !own.has(rule.replace(/^- /, "")));
    cut += rules.length - kept.length;
    return kept.length ? [DENIED, ...kept].join("\n") : undefined;
  });
  if (!cut) return section;
  return parts
    .map((part) => {
      const [, hidden] = MORE.exec(part ?? "") ?? [];
      if (hidden === undefined) return part;
      const others = Number(hidden) - (own.size - cut);
      return others > 0 ? part.replace(hidden, String(others)) : undefined;
    })
    .filter((part) => part !== undefined)
    .join("\n\n");
}

// A copy of a parsed request with the rules in `own` out of that list, or undefined when nothing changes. `memo` keeps
// each text's first answer, so a later request repeats it and the prompt cache holds.
export function withoutOwn(body, own, memo) {
  const names = new Set(own);
  let isChanged = false;
  const textOf = (text) => {
    if (typeof text !== "string" || !text.includes(TITLE)) return text;
    if (!memo.has(text)) memo.set(text, text.replace(SECTION, (section) => shorter(section, names)));
    isChanged ||= memo.get(text) !== text;
    return memo.get(text);
  };
  const messages = (body.messages ?? []).map((message) => ({
    ...message,
    content: Array.isArray(message.content)
      ? message.content.map((block) => (block?.type === "text" ? { ...block, text: textOf(block.text) } : block))
      : textOf(message.content),
  }));
  return isChanged ? { ...body, messages } : undefined;
}
