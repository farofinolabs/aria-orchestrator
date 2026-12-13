# Requirements: `lead` as a task owner

**Spec ID:** 0016
**Status:** Implemented (R1.1 to R5.3, v0.2.10); the R1.1 end-to-end check in a scratch repo is pending until the 0.2.10 plugin is installed

## 1. Summary

Issue #82: the spec skill says a task's owner is "an agent of
`aria.config.json` or `lead` for the main session", and the orchestrate
skill sends tasks owned by `lead` back to the main session. The execute
workflow (`workflows/aria-execute.js`), `agentTypeFor` in
`lib/run-controller.mjs` and the tool guard (`actorTerritory` in
`hooks/tool-guard.mjs`) already handle owner `lead`. But
`aria validate graph` (`lib/validate.mjs`, `graphFindings`) and run
creation (`lib/run-state.mjs`, `graphProblems`) refuse it as an owner
that is not an agent. So work in paths that belong to no agent's
territory (`.github/**`, `package.json`) cannot be a task in a plan. It
lands by hand, outside the run and outside the territory and evidence
checks of `aria run accept` (spec 0009 R3, spec 0012's workflows).

The owner decided (2026-12-09) to accept `lead` with explicit paths
only. A task owned by `lead` declares its own `allowed_paths` and
`verification`. Each path lies outside every agent's territory and
outside the sensitive set. Inside a run, the task is then checked like
any other.

## 2. Goals

- A spec whose `lead` task declares paths no agent owns passes
  `aria validate graph` and creates a run.
- A `lead` task cannot reach an agent's territory, the sensitive set or
  the approval's governance file, and cannot run on default paths or a
  default verification.
- No agent in `aria.config.json` can be named `lead`.
- The skills say exactly when and how to use `lead`.

## 3. Non-goals

- Giving `lead` an implicit territory (for example, every path outside
  the agents' territories). The owner rejected this option for #82.
- Letting a `lead` task write `aria.config.json`. The config is the
  run's governance (`planContract`, `governance`), and changing it
  during a run changes the approved plan.
- Changing how the execute workflow, `agentTypeFor` or the tool guard
  treat `lead`, beyond R4.5 (SEC-0016-P4). They already handle it, and
  this spec only adds tests that fix that behaviour in place.
- The case-sensitivity of the tool guard's own `SENSITIVE_WRITE` and
  `.git` checks (SEC-0016-P2, which predates this spec): follow-up issue.
- An impact rule for `site/**` (SEC-0016-D7): a config change, outside
  this run.
- Moving the release close-out (spec 0012: version bump, CHANGELOG)
  into a `lead` task. That is possible after this spec ships, but it is
  a separate decision.
- Using a `lead` task in this spec's own run: the installed plugin
  (pinned to an earlier release) still refuses `lead`.

## 4. User stories and acceptance criteria

"An agent's territory" is the `allowedPaths` of an agent in
`aria.config.json`. Two paths overlap as `globsOverlap` in
`lib/execution-graph.mjs` defines it, applied to the paths after case
folding (macOS and Windows file systems ignore case, so `.ARIA/runs` is
`.aria/runs`). "The sensitive set" for a `lead` task's paths is:
`.aria/**`, `.git/**`, `.claude/**` (every `CONTROL_FILES` path of
`lib/run-state.mjs` included), `node_modules/**`, `aria.config.json`,
and any path with a segment, glob segments included, that starts with
`.env` or `.dev.vars` or ends with `.pem`.

### R1. As the Lead, I want a task owned by `lead` accepted in the graph, so that work outside the agents' territories runs inside the plan

- **R1.1** WHEN a task's owner is `lead` and its task-meta declares a non-empty `allowed_paths` and a non-empty `verification`, and no rule of R2 applies, `aria validate graph` SHALL report no finding about that task's owner or paths.
- **R1.2** WHEN the graph of R1.1 has no other problem, `aria run plan` (`createRun`) SHALL create the run.
- **R1.3** The graph node of a `lead` task SHALL carry exactly the `allowed_paths` and `verification` its task-meta declares, with nothing added from the config.
- **R1.4** The plan digest of a run whose tasks are all owned by agents SHALL be the same before and after this spec.

### R2. As the owner, I want a `lead` task held to explicit, unowned, non-sensitive paths, so that the main session never does an agent's work or touches the controls

- **R2.1** IF a `lead` task's task-meta has no `allowed_paths` key, or an empty one, THEN `aria validate graph` SHALL report a finding naming the task.
- **R2.2** IF a `lead` task's task-meta has no `verification`, or an empty one, THEN `aria validate graph` SHALL report a finding naming the task.
- **R2.3** IF a positive path of a `lead` task, compared case-folded, overlaps a positive pattern of an agent's territory, and does not lie inside one of that agent's exclusions (`!pattern`), THEN `aria validate graph` SHALL report a finding naming the task, the path and the agent.
- **R2.4** IF a path of a `lead` task, compared case-folded, overlaps the sensitive set, THEN `aria validate graph` SHALL report a finding naming the task and the path.
- **R2.5** IF a path of a `lead` task is absolute, or is not normalised (a `.` or `..` segment, an empty segment, a leading `./`, a backslash, a segment that ends in `.` or a space, or a segment that holds `:`), THEN `aria validate graph` SHALL report a finding naming the task and the path.
- **R2.6** IF any finding of R2.1 to R2.5 applies, THEN `aria run plan` SHALL refuse to create the run and name the same problems.
- **R2.7** A `lead` path SHALL lie inside an agent's exclusion only when it equals the exclusion exactly, or the exclusion ends in `/**` and the path's base starts with the exclusion's base.
- **R2.8** IF a path of a `lead` task is a glob that, compared case-folded, can match `aria.config.json`, or holds a segment with `**` whose case-folded text before `**` can still grow into a name that starts with `.env` or `.dev.vars`, or ends with `.p`, `.pe` or `.pem`, THEN `aria validate graph` SHALL report a finding naming the task and the path (SEC-0016-F1, F2; wording aligned with the implementation for SEC-0016-R2).
- **R2.9** IF a finding of R2.8 applies, THEN `aria run plan` SHALL refuse to create the run and name the same problem.
- **R2.10** IF a path of a `lead` task holds a character outside printable ASCII (U+0020 to U+007E), THEN `aria validate graph` SHALL report a finding naming the task and the path (SEC-0016-R1).
- **R2.11** IF a finding of R2.10 applies, THEN `aria run plan` SHALL refuse to create the run and name the same problem.

### R3. As the owner, I want `lead` reserved, so that a config agent cannot take the main session's name

- **R3.1** IF `aria.config.json` declares an agent named `lead`, THEN loading the config SHALL fail with a problem at `agents.lead` that says the name is reserved for the main session.
- **R3.2** The config schema (`schema/aria.config.schema.json`) SHALL reject an agent named `lead`.

### R4. As the owner, I want the run's other checks unchanged for a `lead` task, so that accepting one proves as much as accepting an agent's task

- **R4.1** WHILE a `lead` task is running, the tool guard SHALL allow the main session to write inside that task's `allowed_paths`.
- **R4.2** WHILE a `lead` task is running, the tool guard SHALL deny a subagent a write inside that task's `allowed_paths` that lies outside the subagent's own territory.
- **R4.3** IF the handoff for a `lead` task names a changed file outside the task's `allowed_paths`, THEN `aria run accept` SHALL refuse it.
- **R4.4** WHEN the handoff and the real change of a `lead` task match its `allowed_paths` and its verification passes, `aria run accept` SHALL complete the task.
- **R4.5** WHEN a tool call comes from a subagent (the payload carries `agent_id`) whose `agent_type` is `lead` or `aria-orchestrator:lead`, the tool guard SHALL resolve it to an actor that is not `lead`, and SHALL deny it the writes R4.1 allows the main session.
- **R4.6** WHILE a `lead` task is running, IF its task-meta on disk no longer passes R2 (its graph node has owner problems), THEN the tool guard SHALL grant the main session none of that task's `allowed_paths`.

### R5. As an author of specs, I want the skills to say exactly when `lead` fits, so that I use it only for unowned paths

- **R5.1** The tasks section of `skills/spec/SKILL.md` SHALL say that `lead` owns only paths outside every agent's territory and outside the sensitive set, that its task-meta must declare `allowed_paths` and `verification`, and that `aria.config.json` is never one of its paths.
- **R5.2** Steps 5–10 of `skills/orchestrate/SKILL.md` SHALL say that the Lead runs a `lead` task with `aria run start`, writes only its `allowed_paths`, writes its handoff with `agent: "lead"`, and runs `aria run accept`.
- **R5.3** The tasks section of `skills/spec/SKILL.md` SHALL say that WHEN a `lead` path is a governance path (`GOVERNANCE_PATH_PATTERNS` of `lib/impact.mjs`, for example `package.json` or `.github/workflows/**`), `security` reviews the plan before dispatch, and every task whose verification runs a script that the `lead` task can change (for example `npm test` with `package.json`) depends on that `lead` task. It SHALL also say that a `lead` task's own verification never runs a script or a config inside its own `allowed_paths` without a check it cannot change (for example `node .github/scripts/release-version.mjs check` with the script outside its paths), and that WHEN a `lead` path is an instruction file (`CLAUDE.md`, `AGENTS.md`), every later agent task depends on that `lead` task.

## 5. Constraints and assumptions

- The owner rules live in `lib/` and are shared by `graphFindings` and
  `graphProblems`, so `validate graph` and `run plan` never disagree
  (the rule of `lib/execution-graph.mjs`'s header).
- `nodeDigest` hashes `owner`, `allowed_paths` and `verification`. It
  does not hash `unknown_owner`, so R1.4 holds if no new key enters the
  contract nodes of an agents-only plan.
- `lib/**`, `schema/**` and `skills/**` match the impact rule
  `plugin-guard-code`, so `security` reviews the plan before dispatch
  and the change before done.

## 6. Open questions

None.
