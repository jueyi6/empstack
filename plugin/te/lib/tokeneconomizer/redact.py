# empstack: this whole file. The port is plugin/hooks/lib/te/redact.mjs; te-redact.test.mjs holds the two together.
"""Commands as TokenEconomizer keeps them: with no value a person typed into one.

What marks a value is its place, not its name: the right side of `NAME=value`, the word after an
option, quoted text, what `echo` prints. A secret under an unusual name is masked too, at the
price of masking harmless values. `text` does what it can for prose and output."""
import re

MASK = "…"
READ = 2000       # characters of a command that are read for its line in a log
SHOWN = 90        # ... and that the line keeps

_TOKEN = re.compile(
    r"(\\\r?\n|[ \t]+)|(\r?\n|\r)|([;|&()<>]+)|"
    r"((?:\"(?:\\[\s\S]|[^\"\\])*\"?|'[^']*'?|\\[^\r\n]|\\(?!\r?\n)|[^ \t\r\n\"'\\;|&()<>])+)")
_PRINTS = re.compile(r"(?:.*[/\\])?(?:echo|printf|setx|Write-Output|Write-Host)(?:\.exe)?", re.I | re.S | re.A)
_FLAG = re.compile(r"--?[A-Za-z][A-Za-z0-9_.-]*")
# Options that are switches, or whose value names a file, a module or a package.
_OPEN = re.compile(
    r"-(?:m|q+|v+|x|s|r|n|i|l|la|al|y|f|rf|C|E|o)|--(?:no-[a-z-]+|quiet|verbose|watch|fix|cached|"
    r"staged|stat|name-only|oneline|frozen|all|yes|recursive|exact|workspace|run|test|project|"
    r"package|extra|group|filter|prefix)")
_SECRET = r"(?:pass(?:w|wd|word|phrase)?|pwd|secret|token|api[_-]?key|auth|authorization|credential|cookie)s?"
# A word that says the next one is a secret: `AUTH`, `user.password`, `API_KEY`, `login`.
_NAMES_ONE = re.compile(r"[A-Za-z0-9_./:$-]*(?:" + _SECRET + r"|login|(?:^|[_.:/-])key)", re.I | re.A)
_LABELLED = re.compile(r"(-*[A-Za-z_-]*" + _SECRET + r"[A-Za-z_-]*):[\s\S]+", re.I | re.A)
_FILE = re.compile(
    r"[A-Za-z0-9_./\\:@*-]+\.(?:py|js|mjs|cjs|ts|tsx|jsx|json|toml|yaml|yml|md|txt|go|rs|java|kt|rb|php|"
    r"c|cc|cpp|h|hpp|cs|sh|ps1|sql|html|css|cfg|ini|lock|xml|proto)")
_USER = re.compile(r"(://)[^ \t\r\n/@]*@|(?<![^/])[^ \t\r\n/@:]+:[^ \t\r\n/@]+@")
_KNOWN_KEY = re.compile(
    r"(?<![A-Za-z0-9])(?:(?:sk|pk|rk|gh[opsur]|github_pat|glpat|xox[abeprs]|hf)[-_]|npm_|pypi-|AKIA|AIza)"
    r"[A-Za-z0-9_-]{8,}")
_LONG = re.compile(r"[A-Za-z0-9_+-]{20,}")


def _long(m):
    w = m.group(0)
    return MASK if re.search(r"[0-9]", w) and re.search(r"[A-Za-z]", w) else w


def _keys(word):
    word = _KNOWN_KEY.sub(MASK, _USER.sub(lambda m: (m.group(1) or "") + MASK + "@", word))
    return word if _FILE.fullmatch(word) else _LONG.sub(_long, word)


def _plain(word):
    """A word with no quote in it."""
    at = word.find("=")
    if at > 0 and word[at:].strip("="):
        return _keys(word[:at]) + "=" + MASK
    m = _LABELLED.fullmatch(word)
    if m:
        return m.group(1) + ":" + MASK
    if re.match(r"-[pPu][^=]{3}", word):
        return word[:2] + MASK
    return _keys(word)


def _word(word):
    q = re.search(r"[\"']", word)
    if q is None:
        return _plain(word)
    if q.start() == 0:
        body = word[1:-1] if len(word) > 1 and word[-1] == word[0] else word[1:]
        at = body.find("=")
        if at > 0 and re.fullmatch(r"[A-Za-z0-9_.$:-]+", body[:at]):
            return word[0] + _plain(body) + word[0]
        inner = MASK if re.search(r"[ \t\r\n\"'{]", body) else _plain(body)
        return word[0] + inner + word[0]
    before = word[:q.start()]
    if before.find("=") > 0:
        return _keys(before[:before.find("=")]) + "=" + MASK
    return _plain(before) + MASK


def command(cmd):
    """`cmd` with every value typed into it masked, and nothing from a here-document on."""
    out, head, prints, hide = [], True, False, False
    for m in _TOKEN.finditer(cmd or ""):
        space, line, op, word = m.groups()
        if space is not None:
            out.append(" " if space[0] == "\\" else space)
        elif line is not None:
            out.append(line)
            head, prints, hide = True, False, False
        elif op is not None:
            if op.startswith("<<") and not op.startswith("<<<"):
                out.append("<<" + MASK)
                break
            out.append(op)
            head, prints, hide = "<" not in op and ">" not in op, False, op.startswith("<<<")
        elif prints:
            if out[-1] != MASK and out[-2:-1] != [MASK]:
                out.append(MASK)
        elif hide and not _FLAG.fullmatch(word) and not _FILE.fullmatch(word):
            out.append(MASK)
            hide = False
        else:
            shown = _word(word)
            out.append(shown)
            assigns = head and "=" in word
            prints = head and _PRINTS.fullmatch(word) is not None
            hide = shown == word and (
                re.fullmatch(r"[+:?]?=", word) is not None
                or (_FLAG.fullmatch(word) is not None and _OPEN.fullmatch(word) is None)
                or (not head and _NAMES_ONE.fullmatch(word) is not None))
            head = assigns
    return "".join(out)


def command_line(cmd):
    """A command as the loop guard's action log shows it: one short line."""
    return re.sub(r"\s+", " ", command((cmd or "").strip()[:READ]).strip())[:SHOWN]


# ---- what an earlier version stored ----------------------------------------------------------
_ACTION = re.compile(r"( *\d+: \$ )([\s\S]*?)((?:  \[(?:err#[0-9a-f]+|edits [^\]]*)\])*)")


def action(line):
    """One entry of an action log (`  3: $ npm test  [err#...]`), its command masked."""
    m = _ACTION.fullmatch(line)
    return m.group(1) + command(m.group(2)) + m.group(3) if m else line


def actions(turn):
    """Mask the action logs of a turn as a session document stores it; True when any changed."""
    changed = False
    for key in ("st", "whole"):
        state = turn.get(key) if isinstance(turn, dict) else None
        recent = state.get("recent") if isinstance(state, dict) else None
        if isinstance(recent, list):
            state["recent"] = [action(x) if isinstance(x, str) else x for x in recent]
            changed = changed or state["recent"] != recent
    return changed


_TEXT_ASSIGN = re.compile(r"(?<![\w.$-])([\w.$-]*\w)=(?!=)(?:\"[^\"\n]*\"|'[^'\n]*'|[^\s\"'`,;)]+)")
_TEXT_LABEL = re.compile(r"((?:" + _SECRET + r")[\"']?\s*:\s*|\b(?:Bearer|Basic)\s+)[^\s\"'`,;)]+", re.I)


def text(value):
    """Prose or output with its assignments, credentials and key-like words masked."""
    value = _TEXT_ASSIGN.sub(lambda m: m.group(1) + "=" + MASK, value or "")
    value = _TEXT_LABEL.sub(lambda m: m.group(1) + MASK, value)
    return _LONG.sub(_long, _KNOWN_KEY.sub(MASK, _USER.sub(
        lambda m: (m.group(1) or "") + MASK + "@", value)))
