This page follows one change through ARIA, from the first sentence to the
published release: who acts at each step, what is checked, and what happens
when something fails. For the reasons behind it, read
[Agentic SDLC](/agentic-sdlc/).

## The whole path

Each column is who acts. The six-sided shapes are decisions: three are yours,
and one is the code's.

<figure class="flowchart">
<svg viewBox="0 0 800 1232" role="img" aria-label="Flowchart of an ARIA run, from the intent to the release. The list below has the same steps in words.">
<defs><marker id="arrow" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0 0 8 4 0 8z"/></marker></defs>
<g class="you"><rect class="lane" x="12" y="8" width="186" height="1216" rx="12"/><text class="lane-name" x="105" y="36">You</text></g>
<g class="lead"><rect class="lane" x="207" y="8" width="186" height="1216" rx="12"/><text class="lane-name" x="300" y="36">The Lead</text></g>
<g class="worker"><rect class="lane" x="402" y="8" width="186" height="1216" rx="12"/><text class="lane-name" x="495" y="36">Role agents</text></g>
<g class="code"><rect class="lane" x="597" y="8" width="186" height="1216" rx="12"/><text class="lane-name" x="690" y="36">Code</text></g>
<path class="edge" d="M185 92 300 92 300 146" marker-end="url(#arrow)"/>
<path class="edge" d="M300 194 300 224" marker-end="url(#arrow)"/>
<path class="edge" d="M380 248 690 248 690 302" marker-end="url(#arrow)"/>
<path class="edge" d="M690 350 690 380" marker-end="url(#arrow)"/>
<path class="edge" d="M610 404 105 404 105 449" marker-end="url(#arrow)"/>
<path class="edge yes" d="M195 482 300 482 300 536" marker-end="url(#arrow)"/>
<text class="edge-name yes" x="252" y="473" text-anchor="middle">approved</text>
<path class="edge" d="M380 568 495 568 495 614" marker-end="url(#arrow)"/>
<path class="edge" d="M575 638 690 638 690 683" marker-end="url(#arrow)"/>
<path class="edge yes" d="M690 749 690 926" marker-end="url(#arrow)"/>
<text class="edge-name yes" x="700" y="828" text-anchor="start">every task</text>
<text class="edge-name yes" x="700" y="844" text-anchor="start">accepted</text>
<path class="edge" d="M610 950 300 950 300 1004" marker-end="url(#arrow)"/>
<path class="edge" d="M220 1028 105 1028 105 1073" marker-end="url(#arrow)"/>
<path class="edge yes" d="M195 1106 690 1106 690 1160" marker-end="url(#arrow)"/>
<text class="edge-name yes" x="252" y="1097" text-anchor="middle">merged</text>
<path class="edge yes" d="M780 716 791 716 791 552 380 552" marker-end="url(#arrow)"/>
<text class="edge-name yes" x="590" y="543" text-anchor="middle">accepted: next task</text>
<path class="edge no" d="M600 716 300 716 300 770" marker-end="url(#arrow)"/>
<text class="edge-name no" x="556" y="707" text-anchor="middle">refused</text>
<path class="edge no" d="M380 794 495 794 495 662" marker-end="url(#arrow)"/>
<text class="edge-name no" x="495" y="812" text-anchor="middle">fix and try again</text>
<path class="edge no" d="M300 818 300 872 195 872" marker-end="url(#arrow)"/>
<text class="edge-name no" x="308" y="858" text-anchor="start">same defect 3 times</text>
<path class="edge no" d="M105 839 105 515" marker-end="url(#arrow)"/>
<text class="edge-name no" x="115" y="668" text-anchor="start">the plan</text>
<text class="edge-name no" x="115" y="684" text-anchor="start">changed</text>
<g class="you"><rect class="node" x="25" y="68" width="160" height="48" rx="9"/><text class="node-name" x="105" y="89">Intent</text><text class="node-note" x="105" y="106">what you want, and why</text></g>
<g class="lead"><rect class="node" x="220" y="146" width="160" height="48" rx="9"/><text class="node-name" x="300" y="167">Spec</text><text class="node-note" x="300" y="184">criteria, design, tasks</text></g>
<g class="lead"><rect class="node" x="220" y="224" width="160" height="48" rx="9"/><text class="node-name" x="300" y="245">1. Reality check</text><text class="node-note" x="300" y="262">spec against repository</text></g>
<g class="code"><rect class="node" x="610" y="302" width="160" height="48" rx="9"/><text class="node-name" x="690" y="323">2. Impact</text><text class="node-note" x="690" y="340">is a review needed?</text></g>
<g class="code"><rect class="node" x="610" y="380" width="160" height="48" rx="9"/><text class="node-name" x="690" y="401">3. Execution graph</text><text class="node-note" x="690" y="418">order, owners, paths</text></g>
<g class="you"><path class="node gate" d="M15 482 39 449H171L195 482 171 515H39Z"/><text class="node-name" x="105" y="479">4. Your click</text><text class="node-note" x="105" y="496">approve the plan?</text></g>
<g class="lead"><rect class="node" x="220" y="536" width="160" height="48" rx="9"/><text class="node-name" x="300" y="557">5. Dispatch</text><text class="node-note" x="300" y="574">each ready task</text></g>
<g class="worker"><rect class="node" x="415" y="614" width="160" height="48" rx="9"/><text class="node-name" x="495" y="635">6. Handoff</text><text class="node-note" x="495" y="652">work, then report</text></g>
<g class="code"><path class="node gate" d="M600 716 624 683H756L780 716 756 749H624Z"/><text class="node-name" x="690" y="713">7. Accepted?</text><text class="node-note" x="690" y="730">checks run again</text></g>
<g class="lead"><rect class="node" x="220" y="770" width="160" height="48" rx="9"/><text class="node-name" x="300" y="791">8–9. Refused</text><text class="node-note" x="300" y="808">back to the owner</text></g>
<g class="you"><path class="node gate" d="M15 872 39 839H171L195 872 171 905H39Z"/><text class="node-name" x="105" y="869">10. You decide</text><text class="node-note" x="105" y="886">retry or re-plan?</text></g>
<g class="code"><rect class="node" x="610" y="926" width="160" height="48" rx="9"/><text class="node-name" x="690" y="947">11. Verify it all</text><text class="node-note" x="690" y="964">gates, security review</text></g>
<g class="lead"><rect class="node" x="220" y="1004" width="160" height="48" rx="9"/><text class="node-name" x="300" y="1025">12. PR ready</text><text class="node-note" x="300" y="1042">with the evidence</text></g>
<g class="you"><path class="node gate" d="M15 1106 39 1073H171L195 1106 171 1139H39Z"/><text class="node-name" x="105" y="1103">Review</text><text class="node-note" x="105" y="1120">do you merge?</text></g>
<g class="code"><rect class="node" x="610" y="1160" width="160" height="48" rx="9"/><text class="node-name" x="690" y="1181">Release</text><text class="node-note" x="690" y="1198">your CI or the skill</text></g>
</svg>
</figure>

## Step by step

<ul class="run-key">
  <li class="you">You</li>
  <li class="lead">The Lead</li>
  <li class="worker">Role agents</li>
  <li class="code">Code that decides</li>
</ul>
<ol class="run">
  <li class="phase"><p>Before the run</p></li>
  <li class="you"><b>Intent</b><small>You</small><span>What you want, and why.</span></li>
  <li class="lead"><b>Spec</b><small>The Lead</small><span>Numbered criteria, a design, and tasks with an owner, paths and checks.</span></li>
  <li class="phase"><p>Plan</p></li>
  <li class="lead"><b>1. Reality check</b><small>The Lead</small><span>Does what the spec says exists really exist?</span></li>
  <li class="code"><b>2. Impact</b><small>Code</small><span>Sensitive paths call for a security review before any code.</span></li>
  <li class="code"><b>3. Execution graph</b><small>Code</small><span>No cycle, no unknown owner, no path outside a territory.</span></li>
  <li class="you gate"><b>4. Your click</b><small>You</small><span>You read the plan and approve it. Until then no task can start.</span><em>No click: the run waits. The plan changed: a new click.</em></li>
  <li class="phase"><p>Build, once for each task</p></li>
  <li class="lead"><b>5. Dispatch</b><small>The Lead</small><span>A draft pull request opens; each ready task goes to its owner.</span></li>
  <li class="worker"><b>6. Handoff</b><small>Role agent</small><span>The agent works inside its paths and reports what it changed.</span></li>
  <li class="code gate"><b>7. Acceptance</b><small>Code</small><span>The controller compares the report with the real change and runs the checks again.</span><em>Accepted: the next task can start.</em></li>
  <li class="lead back"><b>8–9. Refused</b><small>The Lead</small><span>The failure goes back to its owner with the way to reproduce it, and steps 6 and 7 run again.</span><em>The same defect three times: the run stops.</em></li>
  <li class="you back"><b>10. Your decision</b><small>You</small><span>Only when the attempts run out, or a rule reserves the choice for you.</span></li>
  <li class="phase"><p>Close</p></li>
  <li class="code"><b>11. Verify the whole change</b><small>Code and security</small><span>The gates, the project's own closing checks and the final security review.</span></li>
  <li class="lead"><b>12. Pull request ready</b><small>The Lead</small><span>The evidence is written down and the draft is marked ready for review.</span></li>
  <li class="phase"><p>After the run</p></li>
  <li class="you gate"><b>Review and merge</b><small>You</small><span>ARIA never merges.</span></li>
  <li class="code"><b>Release</b><small>Your CI, or the release skill</small><span>Your CI publishes it, or the release skill does after one more click.</span></li>
</ol>

## Before the run: from intent to spec

A run starts from a spec, not from a chat message. If the idea is still vague,
[`interview`](/skills/#interview) asks one question at a time until it is
clear. [`spec`](/skills/#spec) then writes three files: what must be true
(`requirements.md`), how it will be built (`design.md`) and in what order
(`tasks.md`). Each task names one owner, the paths it may write and the
commands that prove it.

## Steps 1 to 4: the plan and your click

You start with `/aria-orchestrator:orchestrate <spec>`. Your Claude Code
session becomes **the Lead**, which coordinates the run.

1. **Reality check.** The Lead compares the spec with the repository. A spec
   that names a file or a command that is not there is corrected first.
2. **Impact.** `impactRules` in your `aria.config.json` say which paths are
   sensitive. A change with a high impact gets a `security` review before the
   first line of code, and another at the end.
3. **Execution graph.** `aria validate graph` checks the order of the tasks,
   their owners and their paths.
4. **Your click.** The Lead shows every task with its owner, its paths and its
   checks, then asks one question. The answer is tied to the exact plan by its
   digest.

Typing "yes" approves nothing. The [`question-hook`](/skills/#question-hook)
records the click, and the controller accepts nothing else.

## Steps 5 to 7: build and prove

The Lead opens a draft pull request and dispatches the tasks that depend on
nothing unfinished. While a task runs, the
[`tool-guard`](/skills/#tool-guard) denies an agent's write outside its paths.

The agent finishes with a **handoff**: what it changed, which criteria it
covers and how it knows. A handoff is a claim, so the controller checks it:

- every changed file is in the handoff and inside the task's paths;
- the task added no line that skips a test or silences a check, unless the
  plan you approved allows it;
- the task's own commands pass again, on a copy of the tree.

Only then is the task accepted, and the tasks that waited for it can start.

## Steps 8 to 10: when something fails

A refusal is a normal part of a run. The failure goes back to the agent that
owns the code, with the command that shows it. No agent fixes another
one's code to make its own check pass.

| What happened | What ARIA does |
|---|---|
| A check is red | Back to the owner, with the reproduction |
| The handoff is incomplete | The same agent completes it |
| The same defect, for the third time | The run stops and asks you |
| A business rule the spec does not cover | Stops at once and asks you |
| A protected test changed outside the plan | Stops at once and asks you |

A run can also be interrupted. Its state is on disk, not in the conversation,
so `aria status` in a new session shows where it stopped and the next command.

## Steps 11 and 12: close

With every task accepted and committed, the whole change is checked as one:
the gates, the closing checks your project defines, and an independent security
review. `aria run close` refuses while a task is not accepted or an accepted
file is not committed.

The Lead then writes the evidence into the pull request, updates the spec's
status and marks the pull request ready.

## From merge to release

Here the run ends. **You review and you merge.**

What follows depends on your project:

- **Your CI publishes releases.** ARIA leaves it alone. This is how ARIA itself
  ships: the merge publishes the version that the pull request carries.
- **You release by hand.** `/aria-orchestrator:release` checks that the default
  branch is ready, lets you pick the version and opens the release pull
  request. After you merge it, one more click approves the exact commit. Only
  then are the tag and the GitHub release published, and
  `aria release verify` checks that they agree.

## See it while it runs

`aria status` shows the step, the progress, who is working and the latest
attempts. [The visual interface](/interface/) explains each icon and colour.
