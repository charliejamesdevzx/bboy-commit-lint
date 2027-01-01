# bboy-commit-lint

Check commit messages against [Conventional Commits 1.0.0](https://www.conventionalcommits.org/en/v1.0.0/), from the command line, a Git hook or JavaScript. Everything runs locally and there are no runtime dependencies.

## Install

Requires Node.js 22 or later. Checking a range also needs Git 2.24 or later.

```bash
npm install --global github:charliejamesdevzx/bboy-commit-lint#v1.0.1
```

## Command line

```bash
bboy-commit-lint .git/COMMIT_EDITMSG
bboy-commit-lint --range v1.0.0..HEAD
echo 'Feature(API): Add export.' | bboy-commit-lint
```

The last command prints:

```text
Feature(API): Add export.
  type: Type "Feature" is not one of: build, chore, ci, docs, feat, fix, perf, refactor, revert, style, test
  type-case: Type "Feature" must be lower case
  scope-case: Scope "API" must be lower case
  full-stop: Description must not end with a full stop
```

A valid message prints nothing. A range prints a summary such as `2 commits checked, 1 failed`.

Exit codes are `0` when every message passes, `1` when one fails, and `2` for a usage, file or Git error.

## Use as a commit-msg hook

This tool never installs a hook. To add one yourself, create `.git/hooks/commit-msg` with this content:

```sh
#!/bin/sh
exec bboy-commit-lint "$1"
```

Then make it executable with `chmod +x .git/hooks/commit-msg`. Anyone can skip a local hook with `git commit --no-verify`, so check the range in CI as well.

A message file is cleaned as Git does: everything from the scissors line down is cut, comment lines are dropped, and blank lines are collapsed. If you changed `core.commentChar`, pass the same value with `--comment-char`. With `git commit -m`, Git keeps lines starting with `#`, but this tool still ignores them. Standard input and ranges are checked without removing comments.

## Rules

| Rule                                                          | Checks                                                                                              |
| ------------------------------------------------------------- | --------------------------------------------------------------------------------------------------- |
| `header-format`                                               | The header is `type: description`, `type(scope): description`, or either with `!` before the colon. |
| `header-length`                                               | The header has at most 72 characters.                                                               |
| `type`, `type-case`                                           | The type is allowed and in lower case.                                                              |
| `scope`, `scope-case`, `scope-format`, `scope-required`       | The scope is allowed, in lower case, not blank, and present if required.                            |
| `description-empty`, `description-format`, `description-case` | There is a description after exactly one space. Its case is not checked by default.                 |
| `full-stop`                                                   | The description does not end with a full stop. An ellipsis is allowed.                              |
| `body-blank-line`                                             | A blank line follows the header.                                                                    |
| `breaking-change`, `footer-blank-line`                        | A breaking change footer is spelled correctly and is not hidden inside a paragraph.                 |
| `empty`, `fixup`                                              | The message is not empty, and is not a fixup when those are refused.                                |

Some of these are stricter than the specification, which allows any type and any case.

### Commits that are not checked

- Merges: in a range, any commit with more than one parent. Elsewhere, a message starting the way Git or a hosting service writes it, such as `Merge branch 'x'`.
- Reverts with Git's own header, `Revert "…"` or `Reapply "…"`, with or without the pull request number that GitHub adds, as in `Revert "…" (#13)`. The form `revert: …` is checked like any other type.
- `fixup!`, `squash!` and `amend!` commits, because they are meant to be squashed. Set `allowFixup` to `false` to refuse them, for example in CI.

## Config

Pass a JSON file with `--config`. No config file is loaded automatically, and unknown settings are errors.

```json
{ "types": ["feat", "fix", "docs"], "scopes": ["api", "ui-*"], "maxHeaderLength": 100 }
```

| Setting                 | Default                                                                                      |
| ----------------------- | -------------------------------------------------------------------------------------------- |
| `types`                 | `build`, `chore`, `ci`, `docs`, `feat`, `fix`, `perf`, `refactor`, `revert`, `style`, `test` |
| `scopes`                | `[]`, which allows any scope. In a pattern, `*` matches any characters.                      |
| `requireScope`          | `false`                                                                                      |
| `maxHeaderLength`       | `72`                                                                                         |
| `typeCase`, `scopeCase` | `"lower"`, or `"any"`                                                                        |
| `descriptionCase`       | `"any"`, or `"lower"` to refuse a capital first letter. Acronyms such as `API` still pass.   |
| `allowFullStop`         | `false`                                                                                      |
| `allowFixup`            | `true`                                                                                       |

## Library

```js
import { cleanMessage, lint, parseCommit, readCommits } from 'bboy-commit-lint';

lint('feat: add export', { maxHeaderLength: 100 }).valid; // true
parseCommit('fix!: drop flag\n\nFixes #12').footers; // [{ token: 'Fixes', separator: ' #', value: '12' }]
cleanMessage(fileContent, '#');
readCommits('v1.0.0..HEAD'); // [{ hash, parents, message }, …]
```

`lint` returns `{ valid, kind, header, problems }`. `matchesPattern`, `resolveConfig` and `validateRange` are exported too.

## Limits and security

- Footers are recognised in the last paragraphs of a message, when each of those paragraphs starts with one. A paragraph starting with `BREAKING CHANGE:` always begins the footers. The specification leaves this open, so other tools may differ on unusual messages.
- A scope is compared as a whole, so `feat(api,ui): …` needs a pattern that matches `api,ui`.
- Messages are limited to one million characters, and ranges to 10,000 commits.
- Git is started directly, without a shell. A range that starts with `-`, or contains spaces, `:` or wildcards, is refused. A single revision such as `HEAD` checks its whole history.
- In CI, fetch enough history for the range to exist.
- Control characters in messages are shown as escapes such as `\u001b`.

See [SECURITY.md](SECURITY.md) to report a vulnerability and [CONTRIBUTING.md](CONTRIBUTING.md) to contribute.

## License

[MIT](LICENSE)
