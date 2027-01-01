# Design: evals of the reviewing agents

**Spec ID:** 0036
**Status:** Draft

## 1. Approach

```text
test/evals/<case>/ ──> claude plugin eval ──> .aria/evals/<time>/ (JSON, HTML)
                             ▲                          │
                   test/evals/run.mjs <─────────────────┘
                     │  limit, summary, comparison
                     └─> test/evals/baseline.json (only with --accept)
```

Claude Code runs the agents and grades. ARIA owns the cases, the limit and the
comparison.

## 2. Interfaces and data

- **Case names carry the kind (R2.3, R2.4):** `security-planted-<slug>`,
  `security-clean-<slug>`, `pr-planted-<slug>`, `pr-clean-<slug>`. The result's
  JSON is documented to hold each case's name, so the summary needs no other
  field to group them.
- **A case:** `prompt.md` (a request a user would type, that asks for the agent's
  review), `case.yaml` (the script, the allowed tools, the turns), a script that
  writes a small repository with a spec and a diff, and `graders/`.
- **Twins (R1.4):** both scripts source one shared file, then write the few files
  that differ. The test compares the two scripts.
- **Graders (R1.5, R1.6):** a `regex` on the last message for the file's name and
  for the blocking level; a `tool_used` that the agent was called; an `llm` for
  "describes how it fails". A clean twin has a `regex` for the absence of a
  blocking level. A review can write "no Critical finding", so the pattern looks
  for a finding's heading as `skills/security` and `skills/pr-review` define it.
- **Runs passed of a case:** a run passes when all of its graders do. The script
  reads this from the runs of the JSON, not from the case's score, which is a mean
  that also counts a half-passed run.
- **Digest (R3.1, R3.6):** SHA-256 of the agent's file, the skills it preloads and
  its line of `lib/model-policy.mjs`.
- **Running `claude` (R2.1):** an array of arguments and no shell, with
  `--eval-dir test/evals --scaffold --ablation none --no-publish --runs 3
  --max-cost-usd <n> --json <file>`. Tested with a fake `claude` that records
  its arguments and writes a prepared result.

## 3. Migrations and rollout

No stored data. The first baseline is recorded by the owner after the merge, as
an ordinary commit. Until then the script prints the numbers and no comparison.

## 4. Risks and alternatives considered

- **Writing a runner on the Agent SDK:** rejected. It would add a dependency and
  repeat isolation, grading, cost and reports that Claude Code has.
- **Real findings copied whole:** rejected. The repository is public, and a model
  may know the fix. Each flaw is rebuilt small, with other names.
- **A planted case with no twin:** rejected. A reviewer that always blocks would
  score full marks.
- **One mixed score:** rejected. A missed flaw and a false block cost different
  things.
- **A refusal in CI when the digest is old:** rejected for now. It would make each
  comma in a prompt a paid run. R3.6 shows it, and the owner decides (question 2).
- **The judge is a model and can be wrong:** R1.7 keeps a deterministic grader in
  each case, and `docs/evals.md` tells the owner to read the failed runs before
  accepting a baseline.
- **A case script runs as the owner, outside the sandbox:** the scripts are in
  this repository and reviewed as code; `security` reviews them with the diff.

## 5. Verification

The script is tested with the fake `claude` for each result: complete, partial,
with an error, a regression by each rule and on both sides of each limit. The
cases are checked as files. What the models do is known only from a paid run,
which the owner makes after the merge.
