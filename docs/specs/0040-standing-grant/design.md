# Design: a standing grant for low-risk plans

**Spec ID:** 0040
**Status:** Draft

## 1. Approach

```text
aria grant plan ─(record: 0038)─> question ─> owner's click ─> grant (registry)
                                                                  │
aria run plan ─> covered? ─yes─> record-approval --grant ─spend 1─┤
                     └─no──> the plan's own question (today)      │
defect of R1.5, blocked run, revoke, last day, last plan ─────────┴─> ended
```

Spec 0002 already added a second kind of click, for a release, next to the
plan's. The grant is a third kind, on the same path: a fixed template, a check
before the question, a record that carries the digest of the hook that wrote it.

## 2. Interfaces and data

- **Grant:** `{ id, agent, paths, plans, expires_on, digest, hook_digest, at }`,
  one line in the shared approval registry of the git common dir. Uses and ends
  are other records that name its id; no line is ever edited.
- **Use (R4.1, R4.3):** one file per plan spent, `<grant-id>.<k>`, with `k` from 1
  to the number of plans, created exclusively (`wx`), as an approval event is
  claimed today. The file holds the run id.
- **Manifest:** `approval.grant_id` next to today's fields, with no `event_id`.
  `approvalProvenanceProblems` gets a branch for it (R4.4). A manifest with both
  or none is refused.
- **Coverage (R3):** a new module, `lib/standing-grant.mjs`, pure over the
  contract, the config and the grant, returns `null` or the first reason.
  "Inside" compares a literal path, or a glob whose fixed prefix lies in a
  grant's `dir/**`; any other glob is not covered. It folds case as spec 0017
  does.
- **Can match (R1.7):** decided the same way. When the answer is not certain, the
  command refuses.
- **Texts:** a `grant` section in both files of `locales/`.

## 3. Migrations and rollout

The registry gains record types that an older plugin does not know. An older
plugin must refuse a run approved under a grant: its origin check looks for a
human event by id and finds none. T1 pins the new manifest's shape so that this
stays true. The option is off by default.

## 4. Risks and alternatives considered

- **An agent spends a grant on something the owner did not expect.** The limits
  of R3 are on paths, kinds of task and commands, not on meaning: a wrong
  sentence in `docs/` can still start. It still needs acceptance, a pull request
  and the owner's merge.
- **Autonomy levels that rise with the numbers:** rejected. Nobody would have
  clicked on the level in force, and the numbers are local files.
- **Skipping the click for plans under some size:** rejected. Size says nothing
  about the paths or the commands.
- **A grant in `aria.config.json`:** rejected. Anyone who can write the file
  could give one.
- **A grant for all agents:** rejected. The record that supports it is of one.

## 5. Verification

Unit tests for each limit, on both sides. The hook is tested with crafted
payloads, as for the plan's question: a subagent, a filled-in answer, a changed
label, a changed limit. The use of a grant is tested with parallel processes
(section below). After the release, by hand: one grant for `docs/**` in a scratch
repository, one plan under it, one plan refused, one `revoke`.

## Concurrency model

- **Actors:** sessions in sibling worktrees that share the git common dir, each
  running `aria`; the question hook; the owner, who can revoke at any time.
- **Events whose order can vary:** two uses of the last plan; a use and a
  revoke; a use and an end by defect; a use and the last day.
- **Invariants:**
  - R4.3: at most `n` runs hold a use record of a grant.
  - R4.2: a refused use approves no run.
  - R5.4: after an end record, no new use is valid.
  - R2.4: at most one live grant per agent.
- **Order rule:** creating a grant, using one and ending one all take one lock
  per repository, in the git common dir, with the lock code of
  `lib/run-state.mjs`. Under it, a use reads the ends, creates its file, saves
  the approved manifest and releases. A crash between the file and the manifest
  loses one plan of the grant and approves nothing.
- **The click:** the hook cannot wait for a lock for long. It records the click,
  and the grant becomes live when `aria grant list` or a use reads it under the
  lock; of two clicks for one agent, the earlier is live and the later is ended.
- **Check:** a property test that runs interleavings of click, use, revoke and
  end over a simulated file system, and one with real processes in two
  worktrees. One run drops the exclusive creation and the lock on purpose, and
  the test must report R4.3 broken.
