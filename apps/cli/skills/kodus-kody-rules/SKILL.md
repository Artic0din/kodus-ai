---
name: kodus-kody-rules
description: Use when the user wants to create, update, view, pause, resume or delete Kody Rules via `kodus rules` command.
---

# Kodus Kody Rules

## Overview

Kody Rules are custom review rules that Kody checks pull requests against, scoped to one repository or `global`.

## Goal

Every rule operation (create, update, view, pause, resume, delete) goes through `kodus rules`, as the instructions files below describe.

## Authentication

- Logged in (`kodus auth login`): every subcommand works, with the same permissions the user has in the web app. If the organization has more than one team, pass `--team <name|id>`; the error lists the team names.
- Team key (`kodus auth team-key`): `create`, `update` and `view` only. `pause`, `resume` and `delete` answer with an auth error asking for `kodus auth login`; relay that to the user instead of retrying.

## Centralized Config Convention

When centralized config is enabled for the selected team/repository scope, `kodus rules create`, `update`, `pause`, `resume` and `delete` may return centralized PR metadata instead of directly changed rule records.

- Treat it as success: report `prUrl` (and `prNumber`), and say the change is pending until that PR is merged and synced. When the output has both direct results and PR metadata, report the PR outcome.

## Shared Workflow

1. Confirm the requested action:

- `create`: add a new rule.
- `update`: modify an existing rule.
- `view`: list all rules or fetch a specific rule.
- `pause`: stop enforcing a rule in reviews but keep it (reversible with `resume`).
- `resume`: enforce a paused rule again.
- `delete`: remove a rule. Prefer `pause` when the user only wants it to stop firing.

2. Resolve repository scope:

- Use `global` when the user does not provide a repository scope. Always confirm if the user intends to use `global` scope when no repository is specified.
- For repository-specific requests with unknown id, run:

```bash
kodus config remote list --json
```

Then select and pass `--repo-id <id>`.

3. Validate rule fields before running commands:

- `title`: short and specific.
- `rule`: clear and actionable guidance.
- `severity`: `low | medium | high | critical`.
- `scope`: `file | pull-request`.
- `path`: optional glob, default effectively `**/*`.

4. Execute the proper command and report results clearly.

## How to Use

Before running each action, load its instructions file, including when the user moves on to a different action mid-task. For a request that fits none of them, clarify which action the user means first.

- [instructions/create-kody-rule.md](instructions/create-kody-rule.md): Guidelines for creating new Kody Rules.
- [instructions/update-kody-rule.md](instructions/update-kody-rule.md): Guidelines for updating existing Kody Rules.
- [instructions/view-kody-rules.md](instructions/view-kody-rules.md): Guidelines for viewing and retrieving Kody Rules.
- [instructions/change-kody-rule-status.md](instructions/change-kody-rule-status.md): Guidelines for pausing, resuming and deleting Kody Rules.

## Structure of a Kody Rule

A Kody Rule typically consists of the following components:

- **Repository ID**: The repository scope where the rule is stored and applied.
    - Use `global` for shared rules that apply across all repositories.
- **Title**: A concise title that captures the essence of the rule.
- **Rule**: A detailed explanation of what the rule is and why it is important.
- **Severity**: A level indicating the importance of the rule (one of "low", "medium", "high" or "critical").
    - **Low**: The rule is a suggestion and can be ignored without significant consequences.
    - **Medium**: The rule should be followed, but violations are not critical. Default severity level.
    - **High**: The rule is important and should be followed to avoid potential issues.
    - **Critical**: The rule is essential and must be followed to prevent severe issues or failures.
- **Scope**: The level at which the rule applies (one of "pull-request" or "file").
    - **Pull Request**: The rule applies to the entire pull request and is evaluated based on the overall changes in the PR.
    - **File**: The rule applies to individual files and is evaluated on a per-file basis. Default scope level.
- **Status**: `active` (enforced in reviews) or `paused` (kept, not enforced).
- **Path**: An optional glob pattern indicating which files the rule applies to.
    - For example, `src/**/*.js` would apply the rule to all JavaScript files in the `src` directory and its subdirectories.
    - Default is all files, `**/*`.

## Example of a Kody Rule

**Title**: Use Async/Await for Asynchronous Operations

**Rule**: Ensure that all asynchronous operations in the codebase use async/await syntax for better readability and error handling. Avoid using raw Promises or callback functions for asynchronous code.

**Severity**: High

**Scope**: File

**Path**: `**/*.ts`

**Repository ID**: `global`
