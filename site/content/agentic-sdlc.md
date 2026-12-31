## The problem

Coding agents are fast, and most of what goes wrong with them is not speed.
An agent that says "done" has made a claim, not shown evidence. A process
written only as advice (write the spec first, ask before you build, stay in
your lane, run the checks) is the first thing skipped when a task gets hard.

Skill packs teach an agent how to work well. The Agentic SDLC that ARIA
implements keeps the teaching, and moves the parts that matter most out of
the prompt and into code that runs whether the agent remembers or not.

## The lifecycle

<ol class="flow">
  <li><span>Intent</span></li>
  <li><span>Spec</span></li>
  <li><span>Plan</span></li>
  <li class="human"><span>Owner approval</span></li>
  <li><span>Dispatch</span></li>
  <li><span>Evidence-based acceptance</span></li>
  <li><span>Review</span></li>
  <li><span>Pull request</span></li>
</ol>

Every change starts as **intent**: what you want and why. It becomes a
**spec** with numbered acceptance criteria and tasks, each owned by one
agent. ARIA checks the spec against the repository and builds a **plan**:
what the change touches, the order the tasks can run in, and which reviews
it needs. Nothing runs until **you approve** the plan. Then each task is
**dispatched** to its owner, **accepted** only on the change it really made,
**reviewed**, and opened as a **pull request**.

Merge and deploy stay outside ARIA's authority. They are yours.

[How ARIA runs](/how-aria-runs/) has the full flowchart: the twelve steps, what
happens when a task is refused, and the way from merge to release.

## The principles

Each principle below names what enforces it. Where a principle is guidance
rather than a guard, it says so.

### Specs before code

A change is described as numbered EARS acceptance criteria (R1.1, R1.2…)
and tasks with an owner and their own checks. `aria validate spec` and
`aria validate graph` check the spec and its execution graph before a run
is created from it. See the [`spec`](/skills/#spec) and
[`interview`](/skills/#interview) skills.

### Approval is a click, never a sentence

The plan is approved by the owner clicking the approval question, and that
approval is bound to the plan's digest: a changed plan needs a new click.
Typing "yes" or "approve" approves nothing. Enforced by the
[`question-hook`](/skills/#question-hook) and
[`prompt-hook`](/skills/#prompt-hook), and by the run controller, which
accepts only approvals the question hook recorded.

### Every agent has a territory

Each agent may write only the paths `aria.config.json` gives it, and
read-only agents only read. Enforced by the
[`tool-guard`](/skills/#tool-guard) hook on every write, shell command and
MCP call.

### Evidence, not claims

A task is accepted only after its checks rerun on the real change and the
files it touched match what it reported. Enforced by
[`aria run accept`](https://github.com/farofinolabs/aria-orchestrator#runs) and
`aria validate handoff`.

### The cheapest model that does the job

Each agent and skill declares its model and effort: Haiku for mechanical
steps, Sonnet for writing tests and reviewing diffs, Opus for the security
judgement that blocks or allows. Enforced by `aria validate contracts`
against the [model policy](https://github.com/farofinolabs/aria-orchestrator#models-and-tokens).

### Gates before push

Before a branch is pushed, the same checks CI would run run locally: the
config, the changed specs and their graphs, the reviewers the change
requires. Enforced by the [`push-gate`](/skills/#push-gate) hook and
`aria gate`.

### Learn from every run

When a run closes, the [`retro`](/skills/#retro) skill turns its mistakes
into proposed automated checks, and the owner keeps the ones worth keeping.
This one is guidance: the retro proposes; it blocks nothing.

## Who does what

- **You, the owner,** describe the intent, approve the plan, and merge.
- **The Lead** (your Claude Code session) runs the protocol: reality check,
  plan, dispatch, acceptance, close-out.
- **Role agents** do the work inside their territory: your project's own
  agents (`backend`, `frontend`…) plus ARIA's `test`, `security`, `pr` and
  `presenter`.
- **The run controller** (`aria run`) holds the state, so a run can stop
  and resume without anyone remembering where it was.
