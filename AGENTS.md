# aria-orchestrator

Instructions for any AI agent that works in this repository. `CLAUDE.md`
imports this file, so a rule is written here once.

ARIA is a Claude Code plugin: spec-driven orchestration, with approval,
territory and evidence rules enforced by code. `README.md` explains what it
does; `aria.config.json` holds this repository's own agents and paths.

## Working here

- Node 24 or later. The plugin has no dependencies; keep it that way.
  `site/` is a separate package with its own.
- `npm test` runs the whole suite and takes several minutes. While you work,
  run the file you need: `node --test test/<name>.test.mjs`.
- Work starts from a spec in `docs/specs/`, with numbered requirements
  (`R#.#`). Code goes in `lib/`, `bin/`, `hooks/` and `workflows/`; prompts
  and documentation in `skills/`, `agents/` and `docs/`; tests in `test/`.
- Code, documentation, commits and pull requests are in English.
- Never weaken a hook, a guard or a test to get past a refusal. Report it.

## Pull requests

- **Pull requests are opened by the `farofino-bot` GitHub App, never by a
  personal account.** `main` needs the approval of the code owner
  (`.github/CODEOWNERS`), and nobody can approve their own pull request.
- Open every pull request with `farofino-pr` (see `farofinolabs/pr-bot`),
  never with `gh pr create`. Push the branch first. It opens a draft;
  `--ready` opens it ready for review.
- If the command is missing or fails, stop and ask the owner. Do not open the
  pull request with a personal account, and do not look for the bot's key or
  token yourself.
- GitHub cannot change a pull request's author. One opened by the wrong
  account is closed and opened again by the bot, from the same branch.
- The owner approves and merges. An agent never does, and never pushes to
  `main`.

## Release on every merge (spec 0012)

Every pull request merged on `main` ships a release. The pull request
carries the release; CI checks it, and `.github/workflows/release.yml` tags
and publishes it after the merge.

Before marking a pull request ready (the orchestrate skill's close-out), and
in any pull request to `main`:

1. Bump the patch version in **both** `.claude-plugin/plugin.json` and
   `package.json` (same value, greater than `main`'s). A minor or major bump
   is the author's choice, never a tool's.
2. Move every entry under `## Unreleased` in `CHANGELOG.md` into a new
   `## <version> — YYYY-MM-DD` section right below it, and leave
   `## Unreleased` empty.

`node .github/scripts/release-version.mjs check --base origin/main` runs the
same check as CI's `version` job. Never push a `v*` tag or run
`gh release create` by hand: the workflow does it at the merge commit.

## A new spec during a run goes in a new worktree (spec 0028)

While a run is unfinished in this checkout (`aria status` shows one that is
not `cancelled`, `failed` or `ready_for_review`), never `git switch` or
`git checkout` a branch here, and never create another spec's directory:
either one makes the open run's `aria run accept` refuse its task.

1. Run `git fetch`, then `aria spec next` for a number no worktree and no
   branch uses.
2. Run `aria spec worktree <NNNN-slug>`. It creates the worktree and its
   branch from `origin/main`, and prints the path.
3. Write the spec from a session opened in that path. The tool guard denies
   this session a write outside its checkout while a task runs.
