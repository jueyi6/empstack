---
name: language
description: Make Claude answer in your language (Korean, Japanese, Chinese, Russian, ...) in every session, or turn that off.
disable-model-invocation: true
---

# Reply language

The arguments are a language and an optional style (for example `한국어 음슴체`), or `off`. From `/empstack:language` they are `$ARGUMENTS`. Sent here by a hook note, they are the language the note names plus any style the user asked for.

1. Run `node "<dir>/set.mjs" <arguments>`, where `<dir>` is the folder holding this file. Pass the language as the user wrote it, English or native name. The script prints the current settings file first, then writes it, removes it (`off`), or with no language lists the supported ones.
2. Show its output in a code block.
3. No language given: ask which one, offering the supported languages from the output, then run step 1 with the answer.
4. Not supported: name the supported languages, and say that languages written in Latin letters cannot be checked, so they are not offered.
5. Written: reply in that language from now on. Tell the user, in it, that the reply check runs from now on and every new session loads the instruction. Removed: say so.
