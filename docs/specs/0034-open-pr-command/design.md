# Design: the command that opens pull requests

**Spec ID:** 0034
**Status:** Draft

## 1. Approach

```text
lib/config.mjs + schema/   ── R1  the option and its limits
skills/, agents/, README   ── R2  how the Lead and the pr agent call it
lib/push-gate.mjs          ── R3  the other ways are refused
```

ARIA never runs the command. It validates the option, the skill tells the Lead
how to use it, and the gate refuses `gh pr create` when it is set.

## 2. Interfaces and data

- **Config (R1):** `pullRequest` joins `KNOWN_KEYS.root` in `lib/config.mjs`,
  with `KNOWN_KEYS.pullRequest = ["command"]`. `normalizeConfig` returns
  `pullRequest: { command: [...] }`, or no key when it is absent. The item
  pattern of R1.3 needs no shell quoting, so the message of the gate and the
  skill can show the command as it is typed.
- **Command contract (R2):** the configured items, then
  `--title <text> --body-file <path>` and, when needed, `--base <branch>`. The
  branch is the current one, already pushed. The command opens a draft, exits
  with 0 and prints the URL. `farofino-pr` already works this way.
- **Gate (R3):** the check goes where `lib/push-gate.mjs` already judges the
  words of a `gh` command, after options are removed, so the readers of
  wrapped commands (spec 0030, R3) cover R3.3 with no new parser. `gh api`
  already has a rule for calls that are not a GET, and R3.2 adds the exact
  `pulls` path to it. The config is read only when such a command is found, so
  other calls pay nothing.

## 3. Migrations and rollout

No stored data. The option is optional, and a project that does not set it
keeps today's behaviour (R3.5). A plugin older than this release reports
`pullRequest` as an unknown key, so the CHANGELOG says to update the plugin
before setting it.

## 4. Risks and alternatives considered

- **A `permissions.deny` rule in Claude Code's settings:** rejected as the only
  answer. It lives on one machine, and it did not take effect in the session
  where it was tried.
- **A boolean such as `forbidGhPrCreate`:** rejected. It says what not to do
  and leaves the agent without the right command.
- **A shell string instead of an array:** rejected. It would need quoting
  rules, and R1.3 would be harder to check.
- **ARIA runs the command itself:** rejected. It would put an outside program
  and its credentials in the controller's path for no gain.
- **Known limit:** a script of the project that calls the GitHub API opens a
  pull request without the gate seeing it (section 3 of requirements.md).

## 5. Verification

Each criterion has a test in the files of T1, on configs and repositories
built under `os.tmpdir()`. The gate's tests run the hook with crafted input and
never call `gh`. After the release, one draft pull request opened by the Lead
through the option, by hand.
