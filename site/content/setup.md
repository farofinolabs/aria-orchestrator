## Requirements

- [Claude Code](https://claude.com/claude-code), where the enforcement
  runs: ARIA's guards are Claude Code hooks.
- Node.js 24 and git.
- The GitHub CLI (`gh`), for pull requests.

Other agents that read `AGENTS.md` get the skills as guidance only; nothing
is enforced there.

## Install

In Claude Code:

<!-- install -->

## Set up your repository

Run:

```text
/aria-orchestrator:setup
```

ARIA reads your repository and proposes an `aria.config.json`: the agents,
the paths each one may write, the reviews that sensitive paths require, and
where your specs live. It writes the file only after you confirm, and it
never overwrites one that exists.

A small config looks like this:

```json
{
  "$schema": "https://raw.githubusercontent.com/farofinolabs/aria-orchestrator/main/schema/aria.config.schema.json",
  "version": 1,
  "agents": {
    "backend": {
      "mode": "write",
      "category": "implementation",
      "allowedPaths": ["src/**"],
      "defaultVerification": ["npm test"]
    },
    "security": {
      "mode": "read-only",
      "category": "audit",
      "allowedPaths": [],
      "defaultVerification": []
    }
  },
  "impactRules": [
    {
      "agent": "security",
      "requirement": "required",
      "rule": "auth-and-data-access",
      "match": ["src/lib/auth/**"]
    }
  ],
  "specs": { "dir": "docs/specs" }
}
```

`impactRules` is how a change to sensitive paths requires a review: here,
anything under `src/lib/auth/` needs the `security` agent. The
[Configuration section of the README](https://github.com/farofinolabs/aria-orchestrator#configuration)
and `templates/aria.config.json` are the reference, and
`aria validate config` reports every problem with its location.

Runtime state goes in `.aria/`, which setup adds to `.gitignore`.

## First steps

1. **Set up** with `/aria-orchestrator:setup`.
2. **Write a spec** with `/aria-orchestrator:spec`: numbered acceptance
   criteria and tasks, each with an owner. Not sure what you want yet? Start
   with `/aria-orchestrator:interview`.
3. **Run it** with `/aria-orchestrator:orchestrate <spec>`. ARIA presents
   the plan and waits for your click before anything is written.
4. **Lost?** `/aria-orchestrator:help` lists every command and the `aria`
   CLI.

## Following a run

`aria status` shows the most recent run at a glance and its next step. To
let Claude follow a run on its own, use
`/loop /aria-orchestrator:follow-run`: each tick observes the run and does
only what the approved plan allows.
