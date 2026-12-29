# Design: QA loop

**Spec ID:** 0032
**Status:** Draft

## 1. Overview

```text
plan ── qa: driver commands, scenarios, QA test and fix tasks (approved)
  │
  ├─ qa agent (read-only) ── report ── aria run qa record ── qa/round-N.json
  │                                                             │
  ├─ follow-run ── BUG inside the plan → test, fix, next round ◄┘
  │              └ SPEC, budget or third repeat → stop, owner decides
  └─ aria run close ── last 2 rounds clean on HEAD, or refuse
```

## 2. The approved driver (R1)

`tasks.md` gets one `yaml qa-meta` block: the driving commands, copied from
the journeys registry, the scenarios, and the ids of the two QA tasks. The
block is part of the plan digest, so the owner's click covers it, and the
plan shows it under its own heading. `aria validate graph` refuses a command
that is not in the registry.

The `qa` agent has Read, Grep, Glob and Bash. A browser tool that the
project already offers is listed in the block as well. For this agent the
tool guard compares each Bash command with the block, character by character,
and allows the read commands of read-only agents.

A driving command may be a long process, such as a server. The agent starts
it in the background and stops it with the block's stop command. The round's
report says whether the stop worked.

## 3. Reports (R2)

`.aria/runs/<run>/qa/round-<N>.json` holds the round, the tree, the result of
each scenario and the findings. The id of a finding is the SHA-256 of
scenario, criterion and expected result, cut to 12 characters. The observed
text does not enter, because it can change between rounds. The file is
written once and never edited; the manifest holds its digest.

## 4. The loop (R3)

One tick of `follow-run` does one step: a round, or the routing of its
findings, or the next round. The state is in the reports and in the tasks.
The two QA tasks are dispatched again for each batch of findings. Their
attempts count per finding id, so R3.4 and the controller's own limit agree.

## 5. Closing (R4)

`closeRunCommand` reads the last rounds, checks their digests and their tree
against `HEAD`, and applies R4.2 itself. It never trusts a "clean" field from
a report.

## 6. Risks and alternatives considered

- **Rounds as normal tasks with a verification command:** rejected. A round
  is a judgement by a model and must not count as a passed check.
- **Let `qa` write the failing test:** rejected. The agent that finds the
  defect does not write its proof.
- **Risk, to settle before the plan:** a QA task that runs again edits files
  that accepted tasks own, and today that voids their acceptance
  (SEC-0022-P28). The reality check decides between a new run with `--carry`
  for each batch and a rule in the controller for QA tasks.
- **Risk:** a page can hold text that tries to direct the agent. It has no
  write tool, and its commands are fixed by the plan.
- **Risk:** cost. Each round reports its tokens, and `qa.tokenLimit` stops
  the loop.

## 7. Migrations and rollout

A project with no `qa-meta` block sees one new line in the output of
`run close` (R4.4). Rollback: revert the commit.
