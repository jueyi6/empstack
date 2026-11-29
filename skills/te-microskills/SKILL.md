---
name: te-microskills
description: Show the repository facts TokenEconomizer injects at session start
disable-model-invocation: true
---

Run this with the Bash tool and show its output verbatim in a code block, with no commentary.

```
te="${CLAUDE_PLUGIN_ROOT}/vendor/tokeneconomizer/scripts/te"; [ -x "$te" ] || te="${TOKENECONOMIZER_HOME:-$HOME/.tokeneconomizer}/bin/te"; "$te" --cwd "$(pwd)" microskills
```
