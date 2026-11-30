---
name: kodus-centralized-config
description: Use when the user wants to manage centralized configuration via `kodus config centralized` commands (status, init, sync, disable, and download).
---

# Kodus Centralized Config

## Goal

Manage centralized configuration through Kodus CLI commands only. Centralized config keeps a team's Kodus configuration files in one repository:

- While it is enabled, every pull request merged to that repository syncs its config into Kodus automatically.
- A manual `sync` overwrites the configuration stored in Kodus with the repository's config.

## Workflow

Run the Kodus CLI commands yourself, unless the user asks otherwise.

1. Confirm team-key authentication is available.

- Centralized config commands require team-key auth.
- If missing, instruct the user to run:

```bash
kodus auth team-key --key <your-key>
```

2. Check current centralized status first when context is unclear.

```bash
kodus config centralized status
```

3. Initialize centralized config when requested.

- Preferred command shape:

```bash
kodus config centralized init [owner/repo] --sync-option <pr|manual>
```

Always run `kodus config remote list` first to get the list of repositories the user has access to and their current selection. You must provide the repo in the shape `owner/repo` for example `organization/repository-name`. If you cannot find the repository in the list, then tell the user about it.

- Defaults and behavior:
- `--sync-option` defaults to `pr`. Defines the behaviour of the initial sync after enabling centralized config.
    - `pr` creates a pull request with their current config. A link to the PR is provided in the command output. Merging the PR triggers a sync to update the configuration in Kodus.
    - `manual` simply enables centralized config without creating a PR, the user will need to create a PR themselves with their desired config or run a manual sync after pushing changes to the repository.
- Pass the repository in the command. Without it, an interactive terminal prompts for a repository and a non-interactive one fails with a "repository is required" error.

4. Sync centralized config on demand.

Run sync only when the user asks for it, never as a follow-up to `init`. Before running it, warn that it overwrites the configuration stored in Kodus, and offer `download` (step 6) as a backup first.

```bash
kodus config centralized sync
```

5. Disable centralized config when requested.

```bash
kodus config centralized disable
```

6. Download centralized config zip artifact.

```bash
kodus config centralized download --out <path/to/centralized-config.zip>
```

- `--out` is required.

## Output Guidance

- Prefer using `--json` to receive structured output.
- When providing output to the user, summarize the key information and next steps rather than dumping raw command output.

## Safety Notes

- Change centralized config through these CLI commands, not by editing backend parameters.
- If repository selection fails, verify the repository is already selected in Kodus (`kodus config remote list`).
