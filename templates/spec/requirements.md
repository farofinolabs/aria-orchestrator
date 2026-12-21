# Requirements: <title>

**Spec ID:** NNNN
**Status:** Draft

<!-- Copy this folder to <specs.dir>/NNNN-slug/ and replace every placeholder.
     This is the only file that creates a requirement: design.md and tasks.md
     only cite the R#.# defined here. -->

## 1. Summary

One to three sentences, including the trigger: what changed for this spec
to exist now.

## 2. Goals

- A measurable outcome, such as "every new route answers 401 without a
  session".

## 3. Non-goals

- What this spec deliberately does not do. It is what keeps a worker from
  widening the scope, and what lets the owner decline a request later.

## 4. User stories and acceptance criteria

Each criterion uses EARS (`WHEN … the system SHALL …`, `IF … THEN the system
SHALL …`, `WHILE …`, `WHERE …`): one behaviour per item, observable from
outside, so each one becomes a test.

### R1. As a <role>, I want <capability>, so that <benefit>

- **R1.1** WHEN <trigger>, the system SHALL <observable response>.
- **R1.2** IF <unwanted condition>, THEN the system SHALL <safe response>.

<!-- A criterion with a threshold (a number, a date or an order) gives an
     example on each side of it and one at the threshold, so the code and
     its test cannot share the same misreading. Example, boundary at 100.00:

     - **R1.3** WHEN an order total is above 100.00, the system SHALL charge
       90% of it; at 100.00 or below, the full total.

     | Order total | Charged |
     |---|---|
     | 99.99 | 99.99 |
     | 100.00 | 100.00 |
     | 100.01 | 90.01 |
-->

## 5. Constraints and assumptions

- What you assumed that, if false, invalidates the design.

## 6. Open questions

- What is genuinely still open, and who decides it.
