# Design: from a production problem back to a spec

**Spec ID:** 0041
**Status:** Draft

## 1. Approach

```text
report (issue or text) ─> incident skill ─> origin + gap ─> owner confirms
                                                              │
      aria metrics (R4.4) <─ aria validate spec (R4.1) <─ draft spec with
                                                          "Escaped from:"
```

The skill holds the judgement. The code holds one line in one format, which is
all that is needed to check and count the origin.

## 2. Interfaces and data

- **`skills/incident/SKILL.md` (new):** the steps of R1 to R3. It follows the
  shape of `skills/retro/SKILL.md`: evidence is data, the owner chooses, one
  draft spec.
- **`lib/spec-parsing.mjs` (R3.2, R4.2):** reads the line next to the `Spec ID`
  and `Status` it already reads, and returns `{ spec, criterion }`, `none` or a
  problem.
- **`lib/validate.mjs` (R4.1, R4.3):** checks that the origin exists.
- **`lib/run-metrics.mjs` (R4.4):** reads the line of the specs in the checkout
  where the command runs.
- **`lib/model-policy.mjs` (R5.2):** effort `high`, as `retro`, because it
  reasons over evidence and writes a contract.

## 3. Migrations and rollout

No stored data. The line is optional, so no existing spec changes.

## 4. Risks and alternatives considered

- **A registry of incidents (`docs/incidents/`):** rejected. It would be a second
  place to keep the same facts, and the draft spec already holds them.
- **Extending `retro`:** rejected. A retro asks what a run got wrong, from the
  run's records. An escaped problem has a different trigger, other evidence and
  may belong to a run whose records are gone.
- **Connecting to an alert or error service:** rejected. It needs credentials and
  runs without the owner, for a step that needs the owner's judgement.
- **A wrong origin:** the owner confirms it with the evidence in view (R1.5,
  R2.5), and the check only proves that it exists.

## 5. Verification

R4 is tested on spec directories built under `os.tmpdir()`. R1 to R3 and R5 are
tested on the skill's text, as for the other skills, which proves what it says
and not what a model does. One real or invented report is run by hand after the
release, with an instruction planted in it (R1.3).
