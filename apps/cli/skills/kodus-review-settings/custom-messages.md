# Custom messages

What Kody posts when a review starts, ends or fails, and how its comments show up. Same levels as the settings (`global`, a repository, `--directory`).

```bash
kodus config remote messages fields --json
kodus config remote messages show . --json
kodus config remote messages set . start.content "Kody is reviewing this PR" --json
kodus config remote messages set . start.content --from-file start-message.md --json
kodus config remote messages set . end.status off --json
kodus config remote messages set global hideComments true --json
kodus config remote messages unset . start.content --json
```

- Fields: `start.content`, `start.status`, `end.content`, `end.status`, `error.content`, `hideComments`, `suggestionCopyPrompt`.
- `start.status` and `end.status` take `every_push`, `only_when_opened` or `off` (`off` keeps the text for later).
- `error.content` is appended below Kody's default comment when a review fails. Setting it turns it on; an empty value posts only the default comment. It has no status.
- `hideComments` (GitHub only) posts Kody's review comments collapsed. `suggestionCopyPrompt` adds a prompt to each suggestion the developer can paste into an AI assistant.
- `set` and `unset` take the repository explicitly (`.` for the current one).
