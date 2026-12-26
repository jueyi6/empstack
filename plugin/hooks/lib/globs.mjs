// Patterns such as `packages/*` matched part by part, in time that a pattern full of stars cannot blow up.

// Whether a list of parts fits a pattern that is a list itself, where a part that `isStar` names stands for any number of them.
export function fits(pattern, parts, isStar, isSame) {
  let [at, star, from] = [0, -1, 0];
  for (let i = 0; i < parts.length; ) {
    if (at < pattern.length && isStar(pattern[at])) [star, from] = [at++, i];
    else if (at < pattern.length && isSame(pattern[at], parts[i])) [at, i] = [at + 1, i + 1];
    else if (star >= 0) [at, i] = [star + 1, ++from];
    else return false;
  }
  return pattern.slice(at).every(isStar);
}
export const isGlob = (part) => /[*?[]/.test(part);
// `[a-z]` and `[!a-z]` stand for one letter.
function isLetter(token, letter) {
  if (token === "?") return true;
  if (token.length < 3) return token === letter;
  const [, not, set] = /^\[([!^]?)(.+)\]$/s.exec(token);
  const isIn = [...set.matchAll(/(.)-(.)|(.)/gs)].some(([, low, high, one]) => (low ? low <= letter && letter <= high : one === letter));
  return isIn !== Boolean(not);
}
export const isNamed = (name, part) => (isGlob(part) ? fits(part.match(/\[[!^]?[^\]]+\]|[\s\S]/g), [...name], (token) => token === "*", isLetter) : name === part);
