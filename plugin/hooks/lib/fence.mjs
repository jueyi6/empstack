// Text from outside, put between <tag> lines it cannot close or open again. The same text always gives the same bytes,
// which a replayed request needs to hit the cache.
export function fenced(tag, text) {
  const own = new RegExp(`<(?=\\s*/?\\s*${tag}\\b)`, "gi");
  return `<${tag}>\n${text.replace(own, "&lt;")}\n</${tag}>`;
}
