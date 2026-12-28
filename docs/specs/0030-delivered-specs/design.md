# Design: count the specs delivered with ARIA

**Spec ID:** 0030
**Status:** Approved (asked for by the owner on 2026-12-27). Built directly, without an ARIA run, so by its own rule it does not count as delivered.

- `site/src/delivered.mjs` holds the rule and both readers. The working-tree
  reader needs no history, because CI's checkout is shallow; the clone reader
  uses `origin/HEAD` and refuses a shallow clone, where the adoption date
  would be wrong.
- `site/scripts/count-delivered.mjs` is the owner's command. CI cannot run
  it: the other repositories are private.
- The count is a floor. A delivered spec whose documents cite no run (0004 and
  0012 here) is left out. A spec that cites only another spec's run would be
  counted, which is why the command prints the list.
