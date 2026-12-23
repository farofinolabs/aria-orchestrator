import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { test } from "node:test";

// Spec 0020: the `test` skill and agents/test.md. Each test names the R#.# it proves.
// It asserts headings and the phrases each criterion requires, never whole paragraphs.

const path = (relative) => new URL(`../${relative}`, import.meta.url);

function read(relative) {
	assert.ok(existsSync(path(relative)), `${relative} does not exist`);
	return readFileSync(path(relative), "utf8");
}

function split(text) {
	const match = text.match(/^---\n([\s\S]*?)\n---\n?([\s\S]*)$/);
	assert.ok(match, "file has no frontmatter");
	return { frontmatter: match[1], body: match[2] };
}

// The text under a `##` heading that starts with `title`, up to the next `##` heading.
function section(body, title) {
	const lines = body.split("\n");
	const at = lines.findIndex((line) => line.startsWith(`## ${title}`));
	assert.ok(at >= 0, `no section headed "## ${title}"`);
	const rest = lines.slice(at + 1);
	const end = rest.findIndex((line) => /^##\s/.test(line));
	return (end < 0 ? rest : rest.slice(0, end)).join("\n");
}

const skill = () => split(read("skills/test/SKILL.md")).body;
const agent = () => split(read("agents/test.md")).body;
const check = () => section(skill(), "A check an agent can use");

test("R1.1: the skill has the section 'A check an agent can use' requiring the project's test command with no manual step", () => {
	const text = check();
	assert.match(text, /test command/i);
	assert.match(text, /login/i);
	assert.match(text, /service start|start(ing)? (a|any) service|starting services?/i);
	assert.match(text, /prompt/i);
});

test("R1.2: failure messages show the expected and the observed value, with one good and one bad example", () => {
	const text = check();
	assert.match(text, /expected/i);
	assert.match(text, /observed/i);
	assert.match(text, /(good|does)[\s\S]*(bad|does not)|(bad|does not)[\s\S]*(good|does)/i, "no example that does and one that does not");
});

test("R1.3: determinism: no fixed sleeps, real clock, random source, network unless injected or seeded, no order dependence", () => {
	const text = check();
	assert.match(text, /determinis/i);
	assert.match(text, /sleep/i);
	assert.match(text, /clock/i);
	assert.match(text, /random/i);
	assert.match(text, /network/i);
	assert.match(text, /inject/i);
	assert.match(text, /seed/i);
	assert.match(text, /order/i);
});

test("R1.4: a flaky test is a defect owned by test; never re-run until it passes; report command, passes and failures", () => {
	const text = check();
	assert.match(text, /flak/i);
	assert.match(text, /defect/i);
	assert.match(text, /owned by `?test`?|`?test`? owns/i);
	assert.match(text, /re-?run/i);
	assert.match(text, /until (it|the test) passes|to green|till it passes/i);
	assert.match(text, /command/i);
	assert.match(text, /passes/i);
	assert.match(text, /failures/i);
});

test("R1.5: agents/test.md names the check contract as a rule of its work", () => {
	const text = agent();
	assert.match(text, /A check an agent can use|check contract/i);
	assert.match(text, /expected/i);
	assert.match(text, /determinis/i);
	assert.match(text, /flak/i);
});

test("R2.3: a test for a criterion with examples asserts every example and invents no other expected value", () => {
	const text = section(skill(), "Derive from the spec");
	assert.match(text, /example/i);
	assert.match(text, /every (boundary )?example|each example|all (the )?examples/i);
	assert.match(text, /invent|different expected value|another expected value/i);
});

test("R3.1: section 'Integration: real dependencies' requires a real database, queue or cache started by the test command", () => {
	const text = section(skill(), "Integration: real dependencies");
	assert.match(text, /database/i);
	assert.match(text, /queue/i);
	assert.match(text, /cache/i);
	assert.match(text, /real/i);
	assert.match(text, /test command/i);
	assert.match(text, /container/i);
});

test("R3.2: a mock or test mode only for a service the project does not control, with the provider's documented error cases", () => {
	const text = section(skill(), "Integration: real dependencies");
	assert.match(text, /mock/i);
	assert.match(text, /test mode/i);
	assert.match(text, /(not|never|does not) control|external API|payment provider/i);
	assert.match(text, /documented error/i);
});

test("R3.3: a shared outside dependency is declared in run.externalResources and the task's exclusive_resources", () => {
	const text = section(skill(), "Integration: real dependencies");
	assert.match(text, /run\.externalResources/);
	assert.match(text, /exclusive_resources/);
	assert.match(text, /shared/i);
});

test("R5.1: section 'End-to-end journeys' requires each test to cite the J# it proves", () => {
	const text = section(skill(), "End-to-end journeys");
	assert.match(text, /J#|\bJ\d\b/);
	assert.match(text, /cite/i);
	assert.match(text, /R#\.#/);
});

test("R5.2: each test creates its own user and data; no test depends on data another created", () => {
	const text = section(skill(), "End-to-end journeys");
	assert.match(text, /own (user|data)/i);
	assert.match(text, /another test|other test/i);
	assert.match(text, /forbid|never|not depend|no test|SHALL NOT/i);
});

test("R5.3: elements found by role, label or visible text; CSS and XPath only without an accessible name", () => {
	const text = section(skill(), "End-to-end journeys");
	assert.match(text, /role/i);
	assert.match(text, /label/i);
	assert.match(text, /visible text/i);
	assert.match(text, /CSS/);
	assert.match(text, /XPath/i);
	assert.match(text, /accessible name/i);
});

test("R5.4: wait for a condition (message, URL, response); no fixed delays", () => {
	const text = section(skill(), "End-to-end journeys");
	assert.match(text, /wait/i);
	assert.match(text, /condition/i);
	assert.match(text, /URL/);
	assert.match(text, /response/i);
	assert.match(text, /fixed (delay|sleep|timeout)s?|sleep/i);
});

test("R5.5: assert every observation point the journey lists, so a special-cased test user fails", () => {
	const text = section(skill(), "End-to-end journeys");
	assert.match(text, /observation point/i);
	assert.match(text, /every|each|all/i);
	assert.match(text, /special-?case/i);
});

test("R5.6: when a new journey test fails, report whether the test or the application is wrong, with evidence, before changing either", () => {
	const text = section(skill(), "End-to-end journeys");
	assert.match(text, /test or the application|test or the app|application or the test/i);
	assert.match(text, /evidence/i);
	assert.match(text, /before (changing|you change|editing)/i);
});

test("R7.1: the property section names round trip, boundary, idempotence and agreement with a slow reference implementation", () => {
	const text = section(skill(), "Properties for pure logic");
	assert.match(text, /round[- ]trip/i);
	assert.match(text, /boundary/i);
	assert.match(text, /idempoten/i);
	assert.match(text, /twice/i);
	assert.match(text, /reference implementation/i);
	assert.match(text, /slow/i);
});

test("R7.2: at least two properties per rule, with the example of a total that always returns 0", () => {
	const text = section(skill(), "Properties for pure logic");
	assert.match(text, /at least two|two properties/i);
	assert.match(text, /constant/i);
	assert.match(text, /returns? 0/i);
	assert.match(text, /never negative|not negative/i);
});

// Spec 0021: Prove-It with expect_red, and invariants proven in the code.

test("R1.8 (0021): the Prove-It section says a Prove-It task declares its red check in expect_red and failed_before_implementation is optional for it", () => {
	const text = section(skill(), "Prove-It");
	assert.match(text, /expect_red/);
	assert.match(text, /failed_before_implementation/);
	assert.match(text, /optional/i);
});

test("R4.4 (0021): each invariant of a concurrency model is proven in the code by a property test or an assertion, because a model checks the design", () => {
	const text = skill();
	assert.match(text, /concurrency model/i);
	assert.match(text, /invariant/i);
	assert.match(text, /propert(y|ies) test/i);
	assert.match(text, /assertion/i);
	assert.match(text, /checks? the design/i);
	assert.match(text, /not the code|rather than the code/i);
});

// Spec 0022: differential, fast loop, journey driving, plausible wrong.

const DIFF = "Differential: the old code is the oracle";
const PLAUSIBLE = "A test that tells right from plausible";

test("R1.14 (0022): the skill has the section '## Differential: the old code is the oracle' saying when to use it", () => {
	const text = section(skill(), DIFF);
	assert.match(text, /rewrite/i);
	assert.match(text, /replacement/i);
	assert.match(text, /refactor/i);
	assert.match(text, /same behaviou?r|unchanged behaviou?r/i);
});

test("R1.14 (0022): the differential command prints one normalized <case><TAB><result> line per case from seeded or recorded inputs", () => {
	const text = section(skill(), DIFF);
	assert.match(text, /<case><TAB><result>/);
	assert.match(text, /one (normalized )?line per case/i);
	assert.match(text, /normaliz/i);
	assert.match(text, /seeded|recorded/i);
});

test("R1.14 (0022): the command lands in the baseline task, before the change, in a directory the changing task does not own", () => {
	const text = section(skill(), DIFF);
	assert.match(text, /baseline task/i);
	assert.match(text, /before the change/i);
	assert.match(text, /directory of its own/i);
	assert.match(text, /does not own/i);
	assert.match(text, /R1\.17/);
	assert.match(text, /R1\.18/);
});

test("R1.14 (0022, SEC-0022-P23): the script imports only the code under test and files in its own directory", () => {
	const text = section(skill(), DIFF);
	assert.match(text, /imports only/i);
	assert.match(text, /code under test/i);
	assert.match(text, /its own directory/i);
});

test("R3.6 (0022): 'A check an agent can use' says a task's verification must be fast enough to run after every change", () => {
	const text = check();
	assert.match(text, /fast enough/i);
	assert.match(text, /after every change/i);
});

test("R3.6 (0022): a suite over the budget belongs in a run.closeChecks layer", () => {
	const text = check();
	assert.match(text, /budget/i);
	assert.match(text, /run\.closeChecks/);
	assert.match(text, /layer/i);
});

test("R4.4 (0022): the skill has the section '## A test that tells right from plausible' asking, per criterion, for the wrong implementation", () => {
	const text = section(skill(), PLAUSIBLE);
	assert.match(text, /each criterion/i);
	assert.match(text, /wrong implementation/i);
});

test("R4.4 (0022): it names an off-by-one at a threshold, a constant and code that special-cases the fixture", () => {
	const text = section(skill(), PLAUSIBLE);
	assert.match(text, /off-by-one/i);
	assert.match(text, /threshold/i);
	assert.match(text, /constant/i);
	assert.match(text, /special-cases? the fixture/i);
});

test("R4.4 (0022): it asks which assertion fails on the wrong implementation and requires a rewrite when none does", () => {
	const text = section(skill(), PLAUSIBLE);
	assert.match(text, /which assertion fails/i);
	assert.match(text, /rewritten|rewrite/i);
	assert.match(text, /none/i);
});

test("R2.6 (0022): journey tests start the app with the commands of '## Driving the app' and find elements as the feature map says", () => {
	const text = section(skill(), "End-to-end journeys");
	assert.match(text, /## Driving the app/);
	assert.match(text, /feature map/i);
});

test("R2.6 (0022): a gotcha the map does not list is reported in the handoff's next, not written into the registry by the test agent", () => {
	const text = section(skill(), "End-to-end journeys");
	assert.match(text, /gotcha/i);
	assert.match(text, /`next`/);
	assert.match(text, /not written into the registry/i);
});

test("R2.6 (0022, SEC-0022-P16, P18): the app is started only through commands of the dispatched task's approved verification or body, and other registry driving commands go to next, never run", () => {
	const text = section(skill(), "End-to-end journeys");
	assert.match(text, /approved/i);
	assert.match(text, /verification/i);
	assert.match(text, /plan digest/i);
	assert.match(text, /driving command/i);
	assert.match(text, /never run/i);
});
