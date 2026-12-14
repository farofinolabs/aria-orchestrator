# Requirements: case-insensitive path checks and lead-plan visibility

**Spec ID:** 0017
**Status:** Implemented (R1.1 to R6.3, v0.2.11); the R1.1 end-to-end check on APFS is pending until the 0.2.11 plugin is installed

## 1. Summary

Spec 0016 let a `lead` task own explicit paths and case-folded its own
owner checks (`leadTaskProblems`). Its security reviews found that the
checks around it still compare paths case-sensitively. They also found
gaps in what the owner sees before approving. On APFS and NTFS,
`certs/KEY.PEM` is `certs/key.pem` and `.GitHub/workflows/x.yml` is
`.github/workflows/x.yml`. The tool guard, the governance list and the
impact rules treat them as different files. This spec resolves the four
follow-up issues of 0016:

- #100: the guard's sensitive set and `.git` checks are case-sensitive.
- #103: governance and impact matching is case-sensitive, and
  `.mcp.json`, `.gitignore` and similar files are not governance.
- #104: the plan the owner approves does not show each task's
  verification; `lead` is reserved case-sensitively; a test comment in
  `test/validate.test.mjs` is false.
- #101: `site/**` matches no impact rule.

## 2. Goals

- No case variant of a sensitive path is written through the tool guard
  when the lower-case spelling is refused.
- No case variant of a governance or impact path escapes the review its
  canonical spelling requires.
- Every task's verification is visible in the plan the owner approves,
  and a plan with a `lead` task always gets the `security` pre-review.
- `Lead`, `LEAD` and any other case variant are refused as agent names.

## 3. Non-goals

- Reading a running task's `allowed_paths` from the approved plan
  instead of `tasks.md` (#102): spec 0018.
- The tool guard's short-glob and operand-renaming residuals (#70
  items 1 and 2): spec 0019.
- Case-folding `!pattern` exclusions in impact rules. An exclusion only
  removes a review, so it stays case-sensitive (closed when unsure; see
  `design.md` §4).
- Changing the agents' territory checks (`pathFitsTerritory`). A case
  variant there fails closed: it lands outside the territory and is
  denied.
- NTFS/Win32 path aliases: trailing dots or spaces, alternate data
  streams (`key.pem::$DATA`) and 8.3 short names (SEC-0017-D5). Case
  folding does not cover them; a follow-up issue tracks them.
- Unicode normalisation (NFC/NFD) of paths. Spec 0016 R2.10 already
  refuses non-ASCII `lead` paths; the guard's case fold below covers
  case only.

## 4. User stories and acceptance criteria

"Folded" means the string after `toUpperCase().toLowerCase()`, the fold
the guard already applies to command text (`hooks/tool-guard.mjs`). It
maps `ſ` and `K` (Kelvin) to `s` and `k`. "The guard's sensitive set" is
`SENSITIVE_WRITE` of `hooks/tool-guard.mjs`: the run state under
`.aria/` (handoffs excepted), `.claude/settings.local.json`, `.git`,
`.env*`, `.dev.vars*`, `*.pem` and `node_modules`.

### R1. As the owner, I want the tool guard to refuse case variants of sensitive paths, so that a broad `lead` glob cannot overwrite a key on a case-insensitive disk (#100)

- **R1.1** IF a Write, Edit or NotebookEdit targets a path whose folded form matches the guard's sensitive set, THEN the tool guard SHALL deny it, naming the path.
- **R1.2** IF a tool targets a path with a component whose folded form is `.git`, THEN the tool guard SHALL deny it with the same reason it gives for `.git`.
- **R1.3** IF a tool targets a path whose folded form is `.claude/settings.json` and that path is not in the running task's territory, THEN the tool guard SHALL deny it.
- **R1.4** IF a Bash command creates a directory whose folded path matches the guard's sensitive set, THEN the tool guard SHALL deny it as it denies the lower-case spelling.
- **R1.5** IF a subagent writes, through a write tool or a Bash write target, a path whose folded form is run state under `.aria/` (handoffs excepted), THEN the tool guard SHALL deny it whether or not a task is running.
- **R1.6** WHEN a path matches none of R1.1 to R1.5 and R1.7 after folding, the tool guard SHALL decide it exactly as before this spec.

- **R1.7** IF a tool targets a path whose folded form lies inside the folded shared approval registry, or is a folded worktree pointer (`worktrees/<name>/gitdir` or `commondir`) of the common dir, THEN the tool guard SHALL deny it as it denies the on-disk spelling, including when the common dir has no `.git` component (a bare or `--separate-git-dir` repository).

### R2. As the owner, I want governance and impact rules matched regardless of case, so that `.GitHub/workflows/x.yml` gets the review `.github/workflows/x.yml` gets (#103)

- **R2.1** WHEN a file's folded form matches a governance pattern, `isGovernancePath` (`lib/impact.mjs`) SHALL return true.
- **R2.2** WHEN a file's folded form matches the folded form of a positive pattern of an impact rule, and the file matches none of that rule's `!pattern` exclusions as written, `fileMatchesRule` SHALL return true.
- **R2.3** IF a file matches a `!pattern` exclusion only after folding, THEN `fileMatchesRule` SHALL NOT exclude it.
- **R2.4** The governance patterns SHALL include `.mcp.json`, `.husky/**`, `.gitignore` at any depth, `.gitattributes` at any depth, `.npmrc` and `.vscode/tasks.json`.
- **R2.5** WHEN `aria classify` receives a file that R2.1 or R2.4 makes governance, it SHALL require `security` with the rule `governance` and name the file.
- **R2.6** WHEN the plan workflow (`workflows/aria-plan.js`) collects a task's concrete paths for `aria classify`, it SHALL pass each path as written, so that the classifier applies R2.1 and R2.2.

### R3. As the owner, I want to see what every task will run as proof, and a security review of any plan with a `lead` task, so that I never approve evidence I did not see (#104 item 1)

- **R3.1** WHEN `aria run plan` prints the plan, each entry of `tasks` SHALL carry the task's `verification` list.
- **R3.2** WHEN the plan workflow returns its result, each entry of `plan.tasks` SHALL carry the task's `verification` list.
- **R3.3** IF any task of the plan is owned by `lead`, THEN the plan workflow SHALL set `high_impact` to true and run the `security` pre-dispatch review.
- **R3.4** Step 4 of `skills/orchestrate/SKILL.md` SHALL say that the Lead shows each task's verification commands when it presents the plan, before asking the approval question, read by the Lead itself from `aria run plan <run-id> --json` (or the run's `plan.json`), not from the workflow's relayed `plan.tasks`.
- **R3.5** The plan digest of an existing run SHALL be the same before and after this spec.

### R4. As the owner, I want `lead` reserved in every case, so that no config agent shadows the main session (#104 item 2)

- **R4.1** IF `aria.config.json` declares an agent whose name folded is `lead`, THEN loading the config SHALL fail with a problem at `agents.<name>` that says the name is reserved for the main session.
- **R4.2** The config schema SHALL reject an agent name whose lower-case form is `lead`.

### R5. As a maintainer, I want the R2.10 test comment to be true (#104 item 3)

- **R5.1** In the R2.10 (0016) block of `test/validate.test.mjs`, every non-ASCII character SHALL be written as a `\u` escape, and the test SHALL assert the same paths as before.

### R6. As the owner, I want changes to the published site's build and dependencies reviewed (#101)

- **R6.1** `aria.config.json` SHALL hold an impact rule `site-build` that requires `security` for every file under `site/` except Markdown and JSON directly under `site/content/`, PNG directly under `site/public/`, `.woff2` and `.txt` directly under `site/public/fonts/`, JSON directly under `site/src/locales/`, and `site/src/styles.css`: everything that runs in the site's CI job (which holds the deploy token) or is deployed as code.
- **R6.2** `aria.config.json` SHALL hold an impact rule `site` that recommends `security` for `site/**`.
- **R6.3** WHEN `aria classify` receives `site/scripts/build.mjs`, `site/worker.mjs` or `site/test/worker.test.mjs`, it SHALL require `security` with the rule `site-build`; WHEN it receives only `site/content/x.md`, it SHALL recommend `security` with the rule `site` and require nothing.

## 5. Constraints and assumptions

- `hooks/**`, `lib/**`, `workflows/**`, `schema/**` and `skills/**`
  match `plugin-guard-code`, so `security` reviews the plan before
  dispatch and the change before done.
- `aria.config.json` is governance and no agent's or `lead` task's
  territory (0016 non-goals). R6 lands as a Lead change outside the
  run, in the same pull request, as config changes did in 0.2.1.
- R2.4 adds reviews and never removes one. Every later change to
  `.gitignore` will need a `security` review. That cost is accepted:
  `.gitignore` feeds `snapshotTree`, and so it changes what accept
  deltas see.
- The installed plugin (0.2.9) runs this spec's own run, so this run
  does not benefit from the changes it makes.

## 6. Open questions

None. R6's split between a required build rule and a recommended site
rule is the Lead's proposal for #101, widened after the pre-dispatch
security review (SEC-0017-P3: the site's CI job runs `npm test` and
`wrangler deploy` with the deploy token, so every executable or deployed
file under `site/` needs a required review). The owner confirms it with
the plan approval or changes it before.
