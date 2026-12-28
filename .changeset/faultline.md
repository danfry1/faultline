---
'faultline': minor
---

A misspelled field in a definition, such as `stauts: 404`, does not compile. It used to be ignored, so the error was sent as a 500.

The `faultline` command follows errors further:

- `faultline diff` reported every error as new if `node_modules` was a link or was above the repository, as in a git worktree.
- Functions that throw an error made by a helper or by a boundary are listed under `undeclared`.
- An error that a boundary converts is `handled` there. It was shown as `ends in`.
- `check` reports a misspelled tag in `isErrorTag(e, 'User.NotFond')`, and warns if the project does not compile.
- `--version` prints the version.
