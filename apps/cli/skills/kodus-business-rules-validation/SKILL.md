---
name: kodus-business-rules-validation
description: Use when the user wants Kodus to validate local diff changes against task requirements, acceptance criteria, or business rules via `kodus pr business-validation`, especially for implementation-vs-task or merge readiness checks.
license: MIT
compatibility: Requires Kodus CLI auth plus Kodus task-management integration (Jira/Linear/Notion/ClickUp) for useful task context retrieval.
metadata:
    author: Kodus
    version: '1.0'
---

# Kodus Business Rules Validation

## Goal

Run Kodus business-rules validation from the current repository diff only.

## Required Inputs

- One local diff scope:
    - default working tree diff
    - or `--staged`
    - or `--branch <name>`
    - or `--commit <sha>`
    - or `[files...]`
- Optional task reference:
    - `--task-url <url>` or `--task-id <id>`
    - Do not pass both.

## Workflow

1. Choose the local scope.

- Default working tree diff when no scope flag is provided.
- Use only one of `--staged`, `--branch`, `--commit`, or `[files...]`.

2. Build and run the command. Add `--format json` (or `--agent`) whenever you will act on the result.

Examples:

```bash
kodus pr business-validation --format json
kodus pr business-validation --staged --task-id KC-1441 --format json
kodus pr business-validation --branch main --task-id KC-1441 --format json
kodus pr business-validation --commit HEAD~1 --task-id KC-1441 --format json
kodus pr business-validation src/service.ts src/use-case.ts --task-id KC-1441 --format json
```

3. Interpret the result.

- `Mode: local diff` means validation over the provided local diff scope.
- With `--format json` (or `--agent`) the verdict is structured: `passed`, and per task each requirement's `state` (`met`, `partial`, `missing`, `check_manually`), `evidence` and the `action` to take.
- If output says missing MCP/task context, report that directly and request integration/context setup.

## Notes

- This is a separate flow from `kodus review`, which does not trigger it.
- Prefer `--task-id` or `--task-url` when the task is not obvious from local context.
- `KC-1441`-style keys are valid.
