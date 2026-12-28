# Requirements: count the specs delivered with ARIA

**Spec ID:** 0030
**Status:** Approved (asked for by the owner on 2026-12-27). Built directly, without an ARIA run, so by its own rule it does not count as delivered.

## 1. Summary

The project page said "6 real specs validated", a number written by hand
after the first sandbox validation. This spec replaces it with the number
of specs delivered with ARIA, counted from evidence in git, here and in
the other repositories that use ARIA.

## 2. Goals

- One rule for "delivered" that anyone with the repository can check.
- This repository's count stays current without anyone editing it.

## 3. Non-goals

- Counting other people's use of ARIA. ARIA reports nothing, and this spec
  does not change that.
- Counting runs or tasks: `.aria/runs/` is local and goes away with its
  worktree.

## 4. Requirements

### R1. What counts

- **R1.1** A spec is delivered when its `requirements.md` status is `Implemented` and one of its documents cites an ARIA run id.
- **R1.2** In another repository, a run id created before `aria.config.json` was added there does not count: bernardo-pet's earlier orchestrator used the same id format.
- **R1.3** This repository is counted at build time, from its working tree.

### R2. The counter

- **R2.1** `node site/scripts/count-delivered.mjs <clone>…` counts each clone's default branch as last fetched, and prints every spec it counted.
- **R2.2** Uncommitted files and other branches are not counted.
- **R2.3** A repository that cannot be counted is reported with the reason.
- **R2.4** `--write` stores only the date, repository names and totals in `site/content/delivered.json`; a private repository's spec names stay out.

### R3. The page

- **R3.1** The provenance section shows the total and how many are outside this repository, in the three languages, with the rule and the date of the count.
