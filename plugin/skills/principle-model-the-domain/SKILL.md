---
name: principle-model-the-domain
description: Name the data shape first and put the rules in a structure, not scattered conditionals.
disable-model-invocation: true
---

# Model the Domain

Name the data shape before you write logic, and encode the domain in it instead of scattering it across conditionals. The right structure makes invalid states unrepresentable and deletes branches.

- Define the core types first. Trace every access pattern and choose structures that match the dominant paths. DRY the structure, not every line.
- Reach for a state machine instead of scattered booleans or phase checks, a typed model instead of loose parameters, a map, registry, or discriminated union instead of branching spread across files, a reducer instead of ad hoc mutations, and an index, queue, or normalized collection where the access pattern calls for it.
- Let the type checker reject what can't happen. Give two values that share a primitive but mean different things their own types, validated once at creation. Make an unhandled variant a compile error. When a schema owns a shape, derive the type from it instead of hand-rolling a parallel one.

Keep boring code when the shape is clear, local, and unlikely to grow. Distrust an abstraction that adds indirection without removing branches or invalid states.

The sign that you skipped this: a feature that grows an if/else chain by one more branch, or a second boolean that must stay in sync with the first.

External data gets its type at the boundary (**boundary-discipline**). For TypeScript syntax, see **typescript-best-practices**.
