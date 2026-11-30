---
name: language
description: Have English replies rewritten in your language, or turn that off.
disable-model-invocation: true
---

# Reply-language check

The argument is a language, or `off`. From `/empstack:language` it is `$ARGUMENTS`. Sent here by a hook note, it is the language the note names. When the note names several languages that share one script, ask which one.

The hook only corrects. Telling Claude which language to answer in belongs in the user's own memory, not in empstack.

1. Run `node "<dir>/set.mjs" <language>`, where `<dir>` is the folder holding this file. Pass the language as the user wrote it, English or native name. A word for off in the user's language, such as `끄기`, means `off`. With no language the script lists the supported ones: ask which one, then run it again.
2. Not supported: name the supported languages, and say that languages written in Latin letters cannot be told from English, so they are not offered.
3. Turned on: say, in that language, that from the next reply on, a reply that comes out mostly English is sent back once to be rewritten. A note between tool calls written in English gets a reminder to write the rest of the turn in that language.
4. Then look at the memory already in your context (`CLAUDE.md` files, `~/.claude/rules/`). If nothing there tells you to answer in that language, say the hook only fixes a reply after it is written, and each fix costs a rewrite. Suggest one line for their memory, in their language, for example `한국어로 답해 줘. 코드, 경로, 오류 메시지는 그대로 둬.`, with any style the user asked for. Offer to add it to `~/.claude/CLAUDE.md`, and write it only on their yes.
5. Turned off: say so. Their memory line, if any, stays.
