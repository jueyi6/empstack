#!/usr/bin/env python3
"""Write plugin/hooks/lib/te/patterns.mjs: the regular expressions of TokenEconomizer's loop guard,
read from its Python (the single source) and spelled so that JavaScript matches the same text.

    python dev/tools/te-patterns.py           write the file
    python dev/tools/te-patterns.py --check   exit 1 when the file is out of date

JavaScript differs from Python in \\w \\d \\s \\b (ASCII there), in `.`, `^` and `$` (more line ends)
and in how letters match whatever their case, so each of those is spelled out.
"""
import re
import sys
from functools import lru_cache
from pathlib import Path

try:
    from re import _constants as sre, _parser as parser
except ImportError:                      # Python 3.10
    import sre_constants as sre
    import sre_parse as parser

ROOT = Path(__file__).resolve().parents[2]
TARGET = ROOT / "plugin" / "hooks" / "lib" / "te" / "patterns.mjs"
sys.path.insert(0, str(ROOT / "plugin" / "te" / "lib"))
sys.dont_write_bytecode = True

from tokeneconomizer.loopguard import shell_edits, state, turn  # noqa: E402
from tokeneconomizer.plugin import hosts  # noqa: E402


# name in patterns.mjs -> (Python pattern, how it is used: "match" holds at the text's start only)
PATTERNS = {
    "TEST_RUN": (state.TEST_RUN_RE, "search"),
    "ERR": (state.ERR_RE, "search"),
    "FAILED_SHAPE": (state._FAILED_SHAPE_RE, "search"),
    "PASSED_LINE": (state._PASSED_LINE_RE, "search"),
    "VAGUE_LINE": (state._VAGUE_LINE_RE, "search"),
    "FAILED_TEST": (state._FAILED_TEST_RE, "search"),
    "FAILS_LEFT": (state._FAILS_LEFT_RE, "all"),
    "NUMBERED": (state._NUMBERED_RE, "all"),
    "TOOK": (state._TOOK_RE, "search"),
    "HEREDOC_START": (shell_edits._HEREDOC_START, "search"),
    "SOURCE_FILE": (shell_edits._SOURCE_FILE, "search"),
    "PYTHON": (shell_edits._PYTHON, "search"),
    "PY_OPEN_LIT": (shell_edits._PY_OPEN_LIT, "all"),
    "PY_OPEN_VAR": (shell_edits._PY_OPEN_VAR, "all"),
    "PY_WRITE_PATH_LIT": (shell_edits._PY_WRITE_PATH_LIT, "all"),
    "PY_WRITE_PATH_VAR": (shell_edits._PY_WRITE_PATH_VAR, "all"),
    "NODE": (shell_edits._NODE, "search"),
    "NODE_WRITE_LIT": (shell_edits._NODE_WRITE_LIT, "all"),
    "NODE_WRITE_VAR": (shell_edits._NODE_WRITE_VAR, "all"),
    "HERE_STRING": (shell_edits._HERE_STRING, "all"),
    "NET_WRITE": (shell_edits._NET_WRITE, "all"),
    "SCRATCH": (shell_edits._SCRATCH, "search"),
    "PATCH_FILE": (shell_edits._PATCH_FILE, "all"),
    "VERIFY": (turn.VERIFY_RE, "match"),
    "QUOTED": (turn._QUOTED_RE, "all"),
    "SEPARATOR": (turn._SEP_RE, "search"),
    "NOT_A_RUN": (turn._NOT_A_RUN_RE, "search"),
    "PREFIX": (turn._PREFIX_RE, "match"),
    "CUTS": (turn._CUTS_RE, "all"),
    "CD": (turn._CD_RE, "match"),
    "REDIRECT": (turn._REDIRECT_RE, "all"),
    "PICKS": (turn._PICKS_RE, "all"),
    "TUNES": (turn._TUNES_RE, "all"),
    "SHOWS": (turn._SHOWS_RE, "search"),
    "REPORT": (turn._REPORT_RE, "match"),
    "DRIVE": (turn._DRIVE_RE, "all"),
    "EXE": (turn._EXE_RE, "all"),
    "PY_LAUNCHER": (turn._PY_LAUNCHER_RE, "match"),
    "DOTNET_NO_TESTS": (turn._DOTNET_NO_TESTS_RE, "search"),
    "RUN_FAILED": (turn._RUN_FAILED_RE, "search"),
    "RUN_PASSED": (turn._RUN_PASSED_RE, "search"),
    "EXIT_CODE": (hosts._EXIT_RE, "search"),
}
FORMS = {"search": ("{}", "u"), "match": ("^(?:{})", "u"), "all": ("{}", "gu")}

WORD = r"\p{L}\p{N}_"
DIGIT = r"\p{Nd}"
SPACE = r"\t-\r\x1c-\x20\x85\xa0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000"
CLASSES = {sre.CATEGORY_WORD: WORD, sre.CATEGORY_DIGIT: DIGIT, sre.CATEGORY_SPACE: SPACE}
NEGATED = {sre.CATEGORY_NOT_WORD: WORD, sre.CATEGORY_NOT_DIGIT: DIGIT, sre.CATEGORY_NOT_SPACE: SPACE}


def char(code):
    c = chr(code)
    if c.isascii() and (c.isalnum() or c == "_"):
        return c
    return f"\\x{code:02x}" if code < 0x100 else f"\\u{{{code:x}}}"


@lru_cache(None)
def cased(code):
    """Every character Python's IGNORECASE matches with this one."""
    folded = re.compile(re.escape(chr(code)), re.I)
    return tuple(x for x in range(0x10000) if folded.fullmatch(chr(x))) if chr(code).isalpha() else (code,)


def members(items, ignorecase):
    out = []
    for op, value in items:
        if op is sre.LITERAL:
            out += [char(c) for c in (cased(value) if ignorecase else (value,))]
        elif op is sre.RANGE:
            lo, hi = value
            out.append(f"{char(lo)}-{char(hi)}")
            if ignorecase:
                extra = {x for c in range(lo, hi + 1) for x in cased(c)} - set(range(lo, hi + 1))
                out += [char(c) for c in sorted(extra)]
        elif op is sre.CATEGORY:
            if value not in CLASSES:
                raise ValueError(f"{value} inside a class")
            out.append(CLASSES[value])
        else:
            raise ValueError(op)
    return "".join(out)


def group(text):
    return f"(?:{text})"


def emit(tree, flags):
    return "".join(node(op, value, flags) for op, value in tree)


def node(op, value, flags):
    ignorecase, multiline = bool(flags & re.I), bool(flags & re.M)
    if op is sre.LITERAL:
        found = cased(value) if ignorecase else (value,)
        return char(found[0]) if len(found) == 1 else f"[{''.join(map(char, found))}]"
    if op is sre.NOT_LITERAL:
        return f"[^{''.join(map(char, cased(value) if ignorecase else (value,)))}]"
    if op is sre.ANY:
        return r"[\s\S]" if flags & re.S else r"[^\n]"
    if op is sre.IN:
        negate = value[0][0] is sre.NEGATE
        items = value[1:] if negate else value
        if len(items) == 1 and items[0][0] is sre.CATEGORY and items[0][1] in NEGATED:
            return f"[{'' if negate else '^'}{NEGATED[items[0][1]]}]"
        return f"[{'^' if negate else ''}{members(items, ignorecase)}]"
    if op is sre.BRANCH:
        return group("|".join(emit(branch, flags) for branch in value[1]))
    if op is sre.SUBPATTERN:
        number, add, remove, inner = value
        inner = emit(inner, (flags | add) & ~remove)
        return f"({inner})" if number is not None else group(inner)
    if op in (sre.MAX_REPEAT, sre.MIN_REPEAT):
        lo, hi, inner = value
        many = {(0, sre.MAXREPEAT): "*", (1, sre.MAXREPEAT): "+", (0, 1): "?"}.get((lo, hi))
        many = many or (f"{{{lo}}}" if lo == hi else f"{{{lo},{'' if hi is sre.MAXREPEAT else hi}}}")
        return group(emit(inner, flags)) + many + ("?" if op is sre.MIN_REPEAT else "")
    if op in (sre.ASSERT, sre.ASSERT_NOT):
        direction, inner = value
        sign = "=" if op is sre.ASSERT else "!"
        return f"(?{'<' if direction < 0 else ''}{sign}{emit(inner, flags)})"
    if op is sre.GROUPREF:
        return group(f"\\{value}")
    if op is sre.AT:
        word = f"[{WORD}]"
        if value is sre.AT_BOUNDARY:
            return f"(?:(?<={word})(?!{word})|(?<!{word})(?={word}))"
        if value is sre.AT_BEGINNING:
            return r"(?<![^\n])" if multiline else "^"
        if value is sre.AT_END:
            return r"(?![^\n])" if multiline else r"(?=\n?$)"
    raise ValueError(f"{op} {value}")


def source(pattern):
    # The parser gives the flags a leading `(?i)` adds; `pattern.flags` has them too.
    return emit(parser.parse(pattern.pattern, pattern.flags & ~re.DEBUG), pattern.flags)


def export(name, pattern, use):
    form, flags = FORMS[use]
    text = form.replace("{}", source(pattern))
    if "`" in text or "${" in text:
        raise ValueError(f"{name} does not fit a template string")
    return f'export const {name} = lazy(String.raw`{text}`, "{flags}");'


def main():
    lines = [
        "// Written by dev/tools/te-patterns.py from TokenEconomizer's Python. Change the Python, then run it.",
        f'export const WORD = String.raw`{WORD}`;',
        f'export const SPACE = String.raw`{SPACE}`;',
        "// Built at the first use: all of them take longer than the rest of the module to load.",
        "const lazy = (source, flags, built) => () => (built ??= new RegExp(source, flags));",
    ]
    lines += [export(name, pattern, use) for name, (pattern, use) in PATTERNS.items()]
    text = "\n".join(lines) + "\n"
    if "--check" in sys.argv[1:]:
        if not TARGET.exists() or TARGET.read_text(encoding="utf-8") != text:
            sys.exit(f"{TARGET.relative_to(ROOT).as_posix()} is out of date: run python dev/tools/te-patterns.py")
        return
    TARGET.write_text(text, encoding="utf-8", newline="\n")


if __name__ == "__main__":
    main()
