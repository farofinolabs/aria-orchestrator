# Tasks: count the specs delivered with ARIA

**Spec ID:** 0033
**Status:** Approved (asked for by the owner on 2026-12-27). Built directly, without an ARIA run, so by its own rule it does not count as delivered.

## Tasks

- [x] **T1** Counter, page and tests (`lead`) → R1.1, R1.2, R1.3, R2.1, R2.2, R2.3, R2.4, R3.1

  ```yaml task-meta
  id: T1
  depends_on: []
  allowed_paths:
    - site/src/delivered.mjs
    - site/src/Page.jsx
    - site/src/render.jsx
    - site/src/locales/en-US.json
    - site/src/locales/es-ES.json
    - site/src/locales/pt-BR.json
    - site/scripts/build.mjs
    - site/scripts/count-delivered.mjs
    - site/content/delivered.json
    - site/test/delivered.test.mjs
    - site/test/page.test.mjs
  verification:
    - npm --prefix site test
  ```
