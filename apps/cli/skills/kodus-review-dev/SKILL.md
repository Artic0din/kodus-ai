---
name: kodus-review-dev
description: Use when the user wants Kodus to review local changes through a local CLI build or non-production API such as `node dist/index.js`, localhost, or QA, including local `--prompt-only` flows.
---

# Kodus Review (Dev)

Follow the `kodus-review` skill, with one difference: run every `kodus` command through the local helper script in place of the installed CLI.

## Local command

- The script is `scripts/run-local-cli.sh`, inside this skill's folder (in the repository: `apps/cli/skills/kodus-review-dev/scripts/run-local-cli.sh`). Call it by that path every time.
- Check it first with `<script> --help`. If it is missing or fails, ask the user to confirm the local path and env values, then stop.
- Review: `<script> review --prompt-only`, plus the same scope flags `kodus-review` uses.
- Team key: `<script> auth team-key --key <key>`.
- The script respects `KODUS_API_URL`, `KODUS_VERBOSE`, and `KODUS_CLI_ENTRYPOINT`.
- Use `--fix` only when the user explicitly asks.
