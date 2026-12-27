# aria-orchestrator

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
