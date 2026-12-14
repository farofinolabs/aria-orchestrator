# Design: case-insensitive path checks and lead-plan visibility

**Spec ID:** 0017
**Status:** Implemented (R1.1 to R6.3, v0.2.11); the R1.1 end-to-end check on APFS is pending until the 0.2.11 plugin is installed

## 1. Approach

**One fold (R1, R2, R4).** Add to `lib/execution-graph.mjs`, next to
`leadTaskProblems`, which already folds:

```js
export function foldCase(text) // → text.toUpperCase().toLowerCase()
```

The guard, `lib/impact.mjs` and `lib/config.mjs` import it. A regex
`i` flag is not used: without the `u` flag it does not map `K`
(U+212A) to `k`, and with it every pattern would need review for
Unicode-mode escapes.

**Tool guard (R1).** `hooks/tool-guard.mjs`:

- `SENSITIVE_WRITE` patterns stay as written, all in lower case, and
  are tested against `foldCase(path)` in `writeVerdict` and in the
  Bash directory check (around line 784). `RUN_STATE` is built from
  `foldCase(STATE_DIR)`, and its `handoffs` exception is tested on
  the folded path too, so `.ARIA/HANDOFFS/x` is a handoff path and
  `.ARIA/runs/x` is run state.
- `subagentRunStateProblem` tests `RUN_STATE` against `foldCase(path)`
  for write tools and `foldCase(resolved)` for Bash write targets
  (R1.5). With no task running, `activeTasks` returns nothing, so this
  function is the only thing keeping a subagent out of run state
  (SEC-0017-P1).
- The `.git` check (`path.split(sep).includes(".git")`) compares
  `foldCase(component) === ".git"`. The approval-registry suffix check
  folds the same way.
- In `protectedPathProblem`, the registry test `inside(path, registry)`
  and the worktree-pointer test `isPointer` compare folded paths on
  both sides (`foldCase(path)` against `foldCase(registry)` and
  `foldCase(worktrees)`), and the pointer file name is compared folded
  (R1.7). Node's JS `realpathSync` keeps the caller's case, so without
  this a bare or `--separate-git-dir` common dir (no `.git` component)
  is reachable as `/repos/PROJ.git/aria/...` on APFS (SEC-0017-D1).
- The `.claude/settings.json` territory check compares
  `foldCase(path)` with the literal and looks up the territory entry
  folded.
- Territory checks (`pathFitsTerritory`) are unchanged (non-goal): a
  case variant of a territory path is denied, which is closed.

**Governance and impact (R2).** `lib/impact.mjs`:

- `GOVERNANCE_PATH_PATTERNS` are rewritten in lower case
  (`/^(claude|agents)\.md$/`, …) and tested against `foldCase(file)`.
  New entries (R2.4): `/^\.mcp\.json$/`, `/^\.husky\//`,
  `/(^|\/)\.gitignore$/`, `/(^|\/)\.gitattributes$/`, `/^\.npmrc$/`,
  `/^\.vscode\/tasks\.json$/`.
- `fileMatchesRule` tests positives as
  `globToRegex(foldCase(pattern)).test(foldCase(file))` and negatives
  as before, on the raw file (R2.3).
- `workflows/aria-plan.js` keeps sending paths as written (R2.6). Its
  `SAFE_PATH` already accepts upper-case letters, so the classifier,
  not the workflow, does the folding. A test proves that a lead path
  `.GitHub/workflows/x.yml` makes the plan high impact.

**Plan visibility (R3).** `lib/run-controller.mjs`, the plan output
(around line 617), maps `verification` into each task next to
`allowed_paths`. The digest is computed from the contract nodes, which
already hold `verification`, so it does not change (R3.5).
`workflows/aria-plan.js` adds `verification` to the task schema
(around line 90) and to the field list of the step 3 prompt (around
line 153). After the classifier, `highImpact` also becomes true when
`tasks.some((task) => String(task?.owner).toLowerCase() === "lead")`,
which needs `owner` in the returned tasks (it is already in the field
list). The orchestrate skill's step 4 gains one sentence (R3.4). The
workflow's `plan.tasks` is the controller agent's retelling of the
command output, so the skill tells the Lead to read the verification it
shows from `aria run plan <run-id> --json` itself (SEC-0017-P4).

**Reserved name (R4).** `checkAgent` compares `foldCase(name)` with
`"lead"`. The schema's `propertyNames` becomes
`{ "not": { "pattern": "^[Ll][Ee][Aa][Dd]$" } }`. JSON Schema has no
case-insensitive flag, and the Unicode variants are refused by the
loader (R4.1), which is what runs.

**Test comment (R5).** The R2.10 (0016) array in
`test/validate.test.mjs` is rewritten with `\u` escapes. The tool guard
denies a subagent `node -e`, node on stdin and interpreter heredocs, so
the task uses the Edit tool with the escape written as literal text
(a backslash, `u`, four hex digits) and checks the block with
`grep -nP '[^\x00-\x7F]'` (SEC-0017-P5).

**Site rules (R6).** Two entries appended to `impactRules` in
`aria.config.json`:

```json
{ "agent": "security", "requirement": "required", "rule": "site-build",
  "match": ["site/**", "!site/content/*.md", "!site/content/*.json",
            "!site/public/*.png", "!site/public/fonts/*.woff2",
            "!site/public/fonts/*.txt", "!site/src/locales/*.json",
            "!site/src/styles.css"] },
{ "agent": "security", "requirement": "recommended", "rule": "site",
  "match": ["site/**"] }
```

`.github/workflows/site.yml` runs `npm ci`, `npm test` (whose `pretest`
is the Vite SSR build plus `scripts/build.mjs`) and `wrangler deploy` in
one job that holds `CLOUDFLARE_API_TOKEN`. So everything that runs there
or ships as code is required: the dependencies, `vite.config.mjs`,
`worker.mjs`, `wrangler.jsonc`, `scripts/**`, `src/**` code and
`test/**` (SEC-0017-P3). Only data file types are left to the
recommended `site` rule: content Markdown and JSON, PNG images, font
files and their licences, locale JSON and the stylesheet. The
exclusions name file types, not whole directories, so a script added
under `content/` or `locales/`, or a `_redirects`, `_headers`, `.js`,
`.html` or `.svg` under `public/` (copied verbatim to the deployed
assets), stays required (config review M1, M2).

Accepted risk (config review L1): `styles.css` is inlined into a
`<style>` element unescaped (`site/src/render.jsx`), and `marked` passes
HTML in content Markdown through (`site/src/Page.jsx`). Both are markup,
not inert data, but the site has no sessions or user data, and a
plain-text edit to `content/setup.md` can already change the install
command users copy, so they stay recommended. Inputs outside `site/`
that feed the build (`assets/brand/**`, the root `.nvmrc`) match no
rule (L2); left to a follow-up issue.
The rules land as a Lead change, reviewed by `security`, committed
before `aria run plan`.

## 2. Interfaces and data

- New export `foldCase` in `lib/execution-graph.mjs`.
- `aria run plan --json`: `tasks[].verification` (array of strings)
  added. Additive; no consumer rejects unknown keys.
- `workflows/aria-plan.js` result: `plan.tasks[].verification` added;
  `high_impact` true for any plan with a `lead` task.
- `aria.config.json`: two impact rules added.

## 3. Migrations and rollout

No stored data changes. Runs created before this spec keep their
digest (R3.5). The change takes effect for this repository's own runs
only after the plugin pin is bumped to the release that holds it.

## 4. Risks and alternatives considered

- **Fold the exclusions too.** Rejected: on a case-sensitive file
  system `src/API/x` and `src/api/x` are different files, and folding
  `!src/api/**` would drop the review for the first. Not folding can
  only add a review.
- **Refuse case-variant lead paths instead of folding** (the other
  option in #103). Rejected: it covers `lead` paths only, while the
  classifier also runs on `git diff` output at review time
  (`changedScope`), where folding is what catches a committed
  `.GitHub/` directory.
- **Show verification only, without forcing review for `lead`** (the
  "or" in #104). Rejected: a `lead` path is outside every agent's
  territory by definition (0016 R2.3), so it is the place where no
  impact rule was written with it in mind. One extra read-only review
  per `lead` plan is cheap.
- **`.gitignore` as governance raises review load.** Accepted (§5 of
  `requirements.md`).
- **Risk: the guard denies a legitimate file such as `docs/ENV.md`.**
  It does not: `.env` patterns need the leading dot, and `ENV.md` folds
  to `env.md`.

## 5. Verification

| Requirement | Test file |
|---|---|
| R1.1 to R1.6 | `test/tool-guard.test.mjs` |
| R2.1 to R2.5 | `test/impact.test.mjs` |
| R2.6, R3.2, R3.3 | `test/workflows.test.mjs` |
| R3.1, R3.5 | `test/run-cli.test.mjs` |
| R3.4 | `test/contracts.test.mjs` |
| R4.1 | `test/config.test.mjs` |
| R4.2 | `test/config-schema.test.mjs` |
| R5.1 | `test/validate.test.mjs` (the block itself, checked by grep) |
| R6.1 to R6.3 | `test/impact.test.mjs`, reading the repository's `aria.config.json` |

R1 cases: `certs/KEY.PEM`, `.ENV`, `.Dev.Vars`, `.GIT/hooks/x`,
`.ARIA/runs/x` (denied), `.ARIA/HANDOFFS/x` (handoff rule), `x.Pem`,
with no task running and a subagent payload (`agent_id` set): Write to
`.ARIA/runs/x/manifest.json` and `echo x > .ARIA/runs/x/events.jsonl`
denied, `.ARIA/HANDOFFS/x` decided as the lower-case handoff path,
`Node_Modules/x`, `.Claude/Settings.json` outside the territory,
`docs/ENV.md` (allowed), and a path with `ſ` such as `.ENſ` that folds
to `.ens` (not sensitive: proves the fold, not a false positive).
