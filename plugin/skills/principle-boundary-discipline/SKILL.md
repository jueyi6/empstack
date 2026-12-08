---
name: principle-boundary-discipline
description: When wiring validation or error handling, guard only at system boundaries.
disable-model-invocation: true
---

# Boundary Discipline

Validate, narrow types, and handle errors where data crosses a system boundary: CLI args, config files, environment variables, external APIs, network and RPC payloads, database rows. Parse raw data into domain types there, and keep transport and framework types out of the public API. Inside, trust the types. Business logic lives in pure functions with no framework dependencies, called by a thin shell.

What two parts of your own system both read or write is a boundary too: a file path, a stored format, a field mapping, an environment variable. Give it one definition both import. Where they cannot share code (two languages, or a runtime that cannot import the other's modules), a test runs the real writer and the real reader together.

Two tests. Is this data crossing a boundary right now? If not, the validation or nil check is redundant, so remove it. Can this be a pure function the shell just calls? If yes, extract it.
