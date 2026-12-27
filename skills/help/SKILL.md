---
name: help
description: >
  Lists every ARIA slash command and every `aria` command, grouped by what
  they are for, with the first three steps for a new project. Use when the
  owner types `/aria-orchestrator:help` to see what they can call.
effort: low
disable-model-invocation: true
---

# ARIA help

Print the three parts below, in order, and nothing else. Do not run any
command other than the one named in part 2.

## 1. Slash commands

Print each group and its lines as written here.

## Start

- `/aria-orchestrator:setup` - propose and write `aria.config.json` for this repository, after you approve it.
- `/aria-orchestrator:cleanup` - remove the local copies of hooks, skills and agents the plugin already provides, after you confirm each one.
- `/aria-orchestrator:orchestrate` - run an approved spec from reality check to close-out.
- `/aria-orchestrator:interview` - confirm the intent, one question at a time, before a spec exists.
- `/aria-orchestrator:spec` - write or close a spec: EARS criteria and `tasks.md`.
- `/aria-orchestrator:journeys` - propose the critical user journeys of this project and write the ones you select to a registry.
- `/aria-orchestrator:follow-run` - one `/loop` tick over the run you selected.
- `/aria-orchestrator:release` - publish a release from the default branch and verify it, with your approval.

## Review

- `/aria-orchestrator:security` - review a change for security before it merges.
- `/aria-orchestrator:pr-review` - review a pull request on five axes with a verdict.
- `/aria-orchestrator:doubt-review` - ask a fresh reviewer to disprove one decision.
- `/aria-orchestrator:presenter` - check a spec's coherence and keep the project-state presentation current.
- `/aria-orchestrator:reality-check` - compare what a spec claims with what the repository holds.
- `/aria-orchestrator:retro` - turn the defects of a finished run into proposed checks, after you approve each one.

## Engineering

- `/aria-orchestrator:test` - write and run tests for a requirement, red before green.
- `/aria-orchestrator:debugging` - find the root cause of a failure before fixing it.
- `/aria-orchestrator:deprecation` - remove code without breaking the people who use it.
- `/aria-orchestrator:source-grounding` - ground a framework decision in the installed version's docs.

## Help

- `/aria-orchestrator:help` - this list.

## 2. The `aria` commands

Run `aria --help` and print its output as it is. Do not summarise it and do
not write from memory: the command is the reference.

## First steps

Print these three steps last:

1. Set up your project with `/aria-orchestrator:setup`.
2. Write a spec with `/aria-orchestrator:spec`.
3. Run it with `/aria-orchestrator:orchestrate <spec>`.
