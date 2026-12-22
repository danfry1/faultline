---
"faultline": minor
---

The package comes with a command that shows every error in a project. `npx faultline` follows each one from where it is created, through the functions that fail with it, to where it is handled. `--html` writes the overview as a page with a diagram per error, and `--json` prints the data.

`npx faultline check` reports duplicate tags and codes, errors that nothing creates, and incomplete boundaries, for use in CI.

The command needs TypeScript 7.1 or later in the project. The library does not.
