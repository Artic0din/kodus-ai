# Skills & docs

Guides that live in the repository (a skill is a folder with a `SKILL.md`, a doc is a Markdown file) that the main review and custom agents follow. They are read from each pull request's target branch; skills open on demand, docs load whole, scripts never run.

```bash
kodus config remote skills list . --json
kodus config remote skills discover . --json
kodus config remote skills add . docs/payments.md .claude/skills/ledger --link main-review --json
kodus config remote skills link . docs/payments.md security-reviewer --json
kodus config remote skills unlink . docs/payments.md main-review --json
kodus config remote skills remove . docs/payments.md --json
```

- `list` shows each item, who follows it (`followedBy`), and, for a repository, whether it exists on the default branch with its issues (`report`). At `global` nothing is read: the paths apply to every repository.
- `discover` lists what was found on the default branch and is not added yet. A candidate with `kodyRuleSource: true` also feeds Kody Rules; linking it can make the same rule comment twice, so say so.
- An item nothing follows does nothing. `add` without `--link` registers it only; link it to `main-review` or an agent (`--link` is repeatable).
- At a directory, items inherited from the repository are listed under `inherited`; change them without `--directory`.
- A conflict ("Someone else changed these skills and docs…") means someone saved in between: run the command again; nothing was saved.
- Linking to a single agent is also available as `kodus agents update <agent> --skill/--doc`.
