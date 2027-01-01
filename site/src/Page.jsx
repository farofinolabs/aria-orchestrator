// The site's pages, in the layout of the "ARIA Page Refreshed" design:
// a sticky header, a serif display face, numbered sections and a columned
// footer. Rendered to static HTML at build time; no React code reaches the
// browser. The only client code is the inline script (copy buttons).

const REPO = "https://github.com/farofinolabs/aria-orchestrator";
const MARKETPLACE = "farofinolabs/aria-orchestrator";

// The pages, in order. Only the Overview is translated; the others are
// English only.
export const PAGES = [
	{ id: "overview" },
	{
		id: "agentic-sdlc",
		path: "/agentic-sdlc/",
		kicker: "Guide",
		title: "Agentic SDLC",
		lede: "How ARIA takes a change from intent to pull request, and what enforces each step.",
		source: "site/content/agentic-sdlc.md",
	},
	{
		id: "how-aria-runs",
		path: "/how-aria-runs/",
		kicker: "Guide",
		title: "How ARIA runs",
		lede: "One change, from the first sentence to the release: every step, who acts, and what happens when something fails.",
		source: "site/content/how-aria-runs.md",
	},
	{
		id: "interface",
		path: "/interface/",
		kicker: "Guide",
		title: "The visual interface",
		lede: "What each icon and colour means in the conversation and in the terminal, and how to change them.",
		source: "site/content/interface.md",
	},
	{
		id: "setup",
		path: "/setup/",
		kicker: "Guide",
		title: "Setup",
		lede: "Install the plugin, configure your repository and run your first spec.",
		source: "site/content/setup.md",
	},
	{
		id: "skills",
		path: "/skills/",
		kicker: "Reference",
		title: "Skills, agents and hooks",
		lede: "Everything the plugin ships, read from its own files when this site was built.",
		source: "site/content/skills.md",
	},
];
const DOC_PAGES = PAGES.filter((page) => page.path);

// Pinned to the latest release when the build could read one, so an install
// never follows unreleased work on main.
export function installCommands(latest) {
	return [
		`/plugin marketplace add ${MARKETPLACE}${latest ? `#${latest.tag}` : ""}`,
		"/plugin install aria-orchestrator@aria",
	];
}

const escapeHtml = (text) =>
	text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

export function formatDate(date, locale) {
	return new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeZone: "UTC" }).format(
		new Date(`${date}T00:00:00Z`),
	);
}

const pad = (index) => String(index + 1).padStart(2, "0");

function Mark({ className }) {
	return <img className={className} src="/aria-mark.svg" width="480" height="432" alt="" />;
}

function Wordmark() {
	return <span className="wordmark">ARIA</span>;
}

// --- Header and footer ---------------------------------------------------------

function Header({ locales, t, home, current }) {
	const links = [
		["why", t.nav.why],
		["how", t.nav.how],
		["docs", t.nav.docs],
		["releases", t.nav.releases],
	];
	return (
		<header className="site-header">
			<div className="container header-row">
				<a className="brand" href={home} aria-label="ARIA">
					<Mark className="brand-mark" />
					<Wordmark />
				</a>
				<nav className="main-nav" aria-label={t.nav.label}>
					{links.map(([id, label]) => (
						<a key={id} href={`${home}#${id}`}>
							{label}
						</a>
					))}
				</nav>
				<div className="header-actions">
					<nav className="controls" aria-label={t.controls.language}>
						<ul className="languages">
							{locales.map(({ code, path, short, name }) => (
								<li key={code}>
									<a
										href={path}
										hrefLang={code}
										lang={code}
										aria-current={current === code ? "page" : undefined}
										title={name}
									>
										{short}
									</a>
								</li>
							))}
						</ul>
					</nav>
					<a className="github-link" href={REPO}>
						{t.nav.github}
					</a>
					<a className="button button-primary button-small" href={`${home}#install`}>
						{t.nav.install}
					</a>
				</div>
			</div>
		</header>
	);
}

const AUTHOR_NAME = "Leandro Aparecido de Siqueira";
const AUTHOR_SITE = "https://leandroaps.com.br";

// The locale's credit line, with the author's name linking to the author's site.
function AuthorCredit({ text }) {
	const at = text.indexOf(AUTHOR_NAME);
	if (at < 0) return <span>{text}</span>;
	return (
		<span>
			{text.slice(0, at)}
			<a href={AUTHOR_SITE}>{AUTHOR_NAME}</a>
			{text.slice(at + AUTHOR_NAME.length)}
		</span>
	);
}

function Footer({ locale, t, home, releases }) {
	const latest = releases[0];
	const columns = [
		[
			t.footer.product,
			[
				[t.nav.why, `${home}#why`],
				[t.nav.how, `${home}#how`],
				[t.nav.install, `${home}#install`],
			],
		],
		[t.footer.docs, DOC_PAGES.map((page, index) => [t.docs.items[index].title, page.path])],
		[
			t.footer.project,
			[
				[t.footer.repository, REPO],
				[t.footer.allReleases, `${REPO}/releases`],
				[t.footer.validation, `${REPO}/blob/main/docs/validation/0001.md`],
				[t.footer.license, `${REPO}/blob/main/LICENSE`],
			],
		],
	];
	return (
		<footer className="site-footer">
			<div className="container footer-grid">
				<div>
					<div className="brand">
						<Mark className="brand-mark brand-mark-large" />
						<Wordmark />
					</div>
					<p className="footer-tagline">{t.footer.tagline}</p>
					<p className="footer-slogan">Complexity orchestrated. Simplicity delivered.</p>
				</div>
				{columns.map(([heading, links]) => (
					<div key={heading}>
						<p className="eyebrow eyebrow-muted">{heading}</p>
						<ul className="footer-links">
							{links.map(([label, href]) => (
								<li key={label}>
									<a href={href}>{label}</a>
								</li>
							))}
						</ul>
					</div>
				))}
			</div>
			<div className="footer-bar">
				<div className="container footer-bar-row">
					<span>
						{latest
							? t.footer.latestRelease.replace("{tag}", latest.tag).replace("{date}", formatDate(latest.date, locale))
							: t.releases.empty}
					</span>
					<span>{t.footer.builtWith}</span>
				</div>
				<div className="container author">
					<img src="/author-mark.png" srcSet="/author-mark@2x.png 2x" width="32" height="32" alt="" loading="lazy" />
					<AuthorCredit text={t.footer.author} />
				</div>
			</div>
		</footer>
	);
}

// --- Home ----------------------------------------------------------------------

function CopyBlock({ releases, t }) {
	const commands = installCommands(releases[0]);
	return (
		<div className="terminal">
			<div className="terminal-bar">
				<span className="terminal-title">
					<span className="dot" />
					<span className="dot" />
					<span className="dot" />
					<span>claude code</span>
				</span>
				<button type="button" className="copy" data-copy={commands.join("\n")} data-copied={t.install.copied}>
					{t.install.copy}
				</button>
			</div>
			<pre>
				<code>
					{commands.map((command) => (
						<span key={command} className="line">
							<span className="prompt" aria-hidden="true">
								${" "}
							</span>
							{command}
							{"\n"}
						</span>
					))}
				</code>
			</pre>
		</div>
	);
}

function SectionHead({ index, label, id, title, children }) {
	return (
		<div className="section-head">
			<p className="eyebrow">
				{index} — {label}
			</p>
			<div>
				<h2 id={id} className="display section-title">
					{title}
				</h2>
				{children ? <p className="section-lede">{children}</p> : null}
			</div>
		</div>
	);
}

function Hero({ t, releases }) {
	return (
		<section className="hero container" aria-labelledby="hero-title">
			<div className="glow" aria-hidden="true" />
			<div className="hero-brand">
				<Mark className="hero-mark logo" />
				<div>
					<p className="eyebrow expansion">Agentic Reasoning and Intelligent Automation</p>
					<p className="descriptor">Agentic SDLC Orchestrator</p>
				</div>
			</div>
			<h1 id="hero-title" className="display hero-title">
				{t.hero.title} <em>{t.hero.emphasis}</em>
			</h1>
			<div className="hero-grid">
				<div>
					<p className="hero-lede">{t.hero.lede}</p>
					<div className="actions">
						<a className="button button-primary" href="/setup/">
							{t.hero.start}
						</a>
						<a className="button button-outline" href="#how">
							{t.hero.how}
						</a>
					</div>
				</div>
				<CopyBlock releases={releases} t={t} />
			</div>
		</section>
	);
}

function Why({ t }) {
	return (
		<section id="why" className="section container" aria-labelledby="why-title">
			<SectionHead index="01" label={t.why.label} id="why-title" title={t.why.title}>
				{t.why.lede}
			</SectionHead>
			<div className="rules indented">
				{t.why.rules.map((rule, index) => (
					<div key={rule.key} className="rule">
						<p className="rule-key">
							{pad(index)} · {rule.key}
						</p>
						<h3>{rule.title}</h3>
						<p>{rule.text}</p>
					</div>
				))}
			</div>
		</section>
	);
}

function How({ t }) {
	return (
		<section id="how" className="section band" aria-labelledby="how-title">
			<div className="container">
				<SectionHead index="02" label={t.how.label} id="how-title" title={t.how.title}>
					{t.how.lede}
				</SectionHead>
				<ol className="steps indented">
					{t.how.steps.map(({ name, text }, index) => (
						<li key={name} className={index === 2 ? "step human" : "step"}>
							<span className="step-number">{pad(index)}</span>
							<span className="display name">{name}</span>
							<span className="step-text">{text}</span>
						</li>
					))}
				</ol>
			</div>
		</section>
	);
}

function Made({ locale, t, plugin, delivered }) {
	const stats = [
		[String(delivered.total), t.made.specs],
		[String(delivered.elsewhere), t.made.elsewhere],
		[t.made.click, t.made.clickLabel],
		[String(plugin.hooks.length), t.made.hooks],
	];
	return (
		<section id="made" className="section container" aria-labelledby="made-title">
			<SectionHead index="03" label={t.made.label} id="made-title" title={t.made.title}>
				{t.made.text}
			</SectionHead>
			<div className="stats indented">
				{stats.map(([value, label]) => (
					<div key={label} className="stat">
						<p className="display stat-value">{value}</p>
						<p className="stat-label">{label}</p>
					</div>
				))}
			</div>
			<p className="stat-label indented">{t.made.counted.replace("{date}", formatDate(delivered.asOf, locale))}</p>
			<p className="indented">
				<a className="strong-link" href={`${REPO}/blob/main/docs/validation/0001.md`}>
					{t.made.report}
				</a>
			</p>
		</section>
	);
}

function Docs({ t }) {
	return (
		<section id="docs" className="section container" aria-labelledby="docs-title">
			<SectionHead index="04" label={t.docs.label} id="docs-title" title={t.docs.title} />
			<ul className="doc-cards indented">
				{DOC_PAGES.map((page, index) => (
					<li key={page.id}>
						<a className="doc-card" href={page.path}>
							<span className="display doc-card-title">{t.docs.items[index].title}</span>
							<span className="doc-card-text">{t.docs.items[index].text}</span>
							<span className="doc-card-read">{t.docs.read}</span>
						</a>
					</li>
				))}
			</ul>
		</section>
	);
}

function Install({ t, releases }) {
	const latest = releases[0];
	return (
		<section id="install" className="install-band" aria-labelledby="install-title">
			<div className="container install-grid">
				<div>
					<p className="eyebrow">05 — {t.install.label}</p>
					<h2 id="install-title" className="display install-title">
						{t.install.title}
					</h2>
					<p className="muted">
						{t.install.intro}
						{latest ? ` ${t.install.latest.replace("{tag}", latest.tag)}` : ""}
					</p>
					<a className="button button-primary" href="/setup/">
						{t.install.fullSetup}
					</a>
				</div>
				<CopyBlock releases={releases} t={t} />
			</div>
		</section>
	);
}

function Releases({ t, locale, releases }) {
	return (
		<section id="releases" className="section container" aria-labelledby="releases-title">
			<SectionHead index="06" label={t.releases.label} id="releases-title" title={t.releases.title} />
			{releases.length === 0 ? (
				<p className="indented muted">{t.releases.empty}</p>
			) : (
				<ul className="releases indented">
					{releases.map((release, index) => (
						<li key={release.tag}>
							<a href={release.url}>
								<span className="release-tag">
									{release.tag}
									{index === 0 ? <span className="badge">{t.releases.latest}</span> : null}
									{release.prerelease ? <span className="badge badge-muted">{t.releases.prerelease}</span> : null}
								</span>
								{release.name !== release.tag ? <span className="release-name">{release.name}</span> : null}
								<time className="release-date" dateTime={release.date}>
									{formatDate(release.date, locale)}
								</time>
							</a>
						</li>
					))}
				</ul>
			)}
			<p className="indented">
				<a className="quiet-link" href={`${REPO}/releases`}>
					{t.releases.all}
				</a>
			</p>
		</section>
	);
}

function Overview({ locale, t, releases, plugin, delivered }) {
	return (
		<>
			<Hero t={t} releases={releases} />
			<Why t={t} />
			<How t={t} />
			<Made locale={locale} t={t} plugin={plugin} delivered={delivered} />
			<Docs t={t} />
			<Install t={t} releases={releases} />
			<Releases t={t} locale={locale} releases={releases} />
		</>
	);
}

// --- Doc pages -----------------------------------------------------------------

function DocNav({ page, headings, t }) {
	return (
		<aside className="doc-nav">
			<nav aria-label={t.docs.pages}>
				<p className="eyebrow eyebrow-muted">{t.docs.pages}</p>
				<ul className="pages">
					{DOC_PAGES.map((entry) => {
						const current = entry.id === page.id;
						return (
							<li key={entry.id}>
								<a href={entry.path} aria-current={current ? "page" : undefined}>
									{entry.title}
								</a>
								{current && headings.length ? (
									<ol className="anchors" aria-label={t.docs.onThisPage}>
										{headings.map(({ id, text }) => (
											<li key={id}>
												<a href={`#${id}`}>{text}</a>
											</li>
										))}
									</ol>
								) : null}
							</li>
						);
					})}
				</ul>
			</nav>
		</aside>
	);
}

function PageHead({ page, t }) {
	return (
		<header className="page-head">
			<p className="eyebrow">{page.kicker}</p>
			<h1 className="display page-title">{page.title}</h1>
			<p className="page-lede">{page.lede}</p>
			<p className="edit">
				<a href={`${REPO}/blob/main/${page.source}`}>{t.docs.edit}</a>
			</p>
		</header>
	);
}

function Prose({ html }) {
	return <div className="prose" dangerouslySetInnerHTML={{ __html: html }} />;
}

function installHtml(releases) {
	const latest = releases[0];
	const note = latest ? `<p class="note">Pinned to the latest release, ${escapeHtml(latest.tag)}.</p>` : "";
	return `<pre><code>${escapeHtml(installCommands(latest).join("\n"))}</code></pre>${note}`;
}

// The icon table, from the brand tokens the plugin itself draws with.
function iconsHtml(icons) {
	const rows = icons.map(
		({ symbol, nerd, ascii, color, meaning }) =>
			`<tr><td><span class="icon" style="color:${escapeHtml(color)}">${escapeHtml(symbol)}</span></td><td>${escapeHtml(meaning)}</td><td>${ascii ? `<code>${escapeHtml(ascii)}</code>` : "none"}</td><td>${escapeHtml(nerd)}</td></tr>`,
	);
	return `<div class="table-scroll"><table class="icons"><thead><tr><th>Icon</th><th>Meaning</th><th>ASCII</th><th>Nerd Font</th></tr></thead><tbody>${rows.join("")}</tbody></table></div>`;
}

// Text with `code` spans, as the plugin's descriptions write it.
function Inline({ text, capitalize }) {
	const value = capitalize ? text.charAt(0).toUpperCase() + text.slice(1) : text;
	return value.split(/`([^`]+)`/).map((part, index) => (index % 2 ? <code key={index}>{part}</code> : part));
}

function Meta({ items }) {
	return (
		<ul className="meta">
			{items.filter(Boolean).map((item) => (
				<li key={item}>{item}</li>
			))}
		</ul>
	);
}

export const SKILLS_HEADINGS = [
	{ id: "skills-list", text: "Skills" },
	{ id: "agents", text: "Agents" },
	{ id: "hooks", text: "Hooks" },
	{ id: "workflows", text: "Workflows" },
];

function SkillsReference({ plugin }) {
	const { groups, agents, hooks, workflows } = plugin;
	return (
		<>
			<section id="skills-list" aria-labelledby="skills-list-title">
				<h2 id="skills-list-title">Skills</h2>
				<p className="note">
					Grouped as <code>/aria-orchestrator:help</code> groups them. Each one is a slash command.
				</p>
				{groups.map((group) => (
					<div key={group.name} className="group">
						<h3>{group.name}</h3>
						<ul className="entries">
							{group.skills.map((skill) => (
								<li key={skill.name} id={skill.name} className="entry">
									<p className="entry-name">
										<code>/aria-orchestrator:{skill.name}</code>
									</p>
									<p className="entry-summary">
										<Inline text={skill.summary} capitalize />
									</p>
									<p className="entry-text">
										<Inline text={skill.description} />
									</p>
									<Meta items={[skill.effort && `Effort: ${skill.effort}`]} />
									<a className="entry-source" href={`${REPO}/blob/main/skills/${skill.name}/SKILL.md`}>
										SKILL.md
									</a>
								</li>
							))}
						</ul>
					</div>
				))}
			</section>
			<section id="agents" aria-labelledby="agents-title">
				<h2 id="agents-title">Agents</h2>
				<p className="note">
					ARIA's core roles. Your project's own agents (<code>backend</code>, <code>frontend</code>…) live in its{" "}
					<code>.claude/agents/</code>.
				</p>
				<ul className="entries">
					{agents.map((agent) => (
						<li key={agent.name} id={`agent-${agent.name}`} className="entry">
							<p className="entry-name">
								<code>{agent.name}</code>
							</p>
							<p className="entry-text">
								<Inline text={agent.description} />
							</p>
							<Meta
								items={[
									`Model: ${agent.model}`,
									agent.effort && `Effort: ${agent.effort}`,
									agent.readOnly ? "Read-only" : "Writes its own paths",
								]}
							/>
							<a className="entry-source" href={`${REPO}/blob/main/agents/${agent.file}`}>
								{agent.file}
							</a>
						</li>
					))}
				</ul>
			</section>
			<section id="hooks" aria-labelledby="hooks-title">
				<h2 id="hooks-title">Hooks</h2>
				<p className="note">
					The guards Claude Code runs around every tool call. They are operational controls, not a sandbox:
					acceptance still compares the real change.
				</p>
				<ul className="entries">
					{hooks.map((hook) => (
						<li key={hook.script} id={hook.script.replace(/\.mjs$/, "")} className="entry">
							<p className="entry-name">
								<code>{hook.script}</code>
							</p>
							<p className="entry-text">{hook.does}</p>
							<Meta items={hook.on.map((on) => `On ${on}`)} />
							<a className="entry-source" href={`${REPO}/blob/main/hooks/${hook.script}`}>
								{hook.script}
							</a>
						</li>
					))}
				</ul>
			</section>
			<section id="workflows" aria-labelledby="workflows-title">
				<h2 id="workflows-title">Workflows</h2>
				<p className="note">Scripts that sequence agents around the run controller.</p>
				<ul className="entries">
					{workflows.map((workflow) => (
						<li key={workflow.name} id={workflow.name} className="entry">
							<p className="entry-name">
								<code>/aria-orchestrator:{workflow.name}</code>
							</p>
							<p className="entry-text">
								<Inline text={workflow.description} />
							</p>
							<a className="entry-source" href={`${REPO}/blob/main/workflows/${workflow.file}`}>
								{workflow.file}
							</a>
						</li>
					))}
				</ul>
			</section>
		</>
	);
}

function DocPage({ page, t, releases, content, plugin, icons, headings }) {
	return (
		<div className="container doc-shell">
			<DocNav page={page} headings={headings} t={t} />
			<div className="doc-main">
				<PageHead page={page} t={t} />
				{page.id === "skills" ? (
					<>
						<Prose html={content.html} />
						<SkillsReference plugin={plugin} />
					</>
				) : (
					<Prose
						html={content.html
							.replace("<!-- install -->", () => installHtml(releases))
							.replace("<!-- icons -->", () => iconsHtml(icons))}
					/>
				)}
			</div>
		</div>
	);
}

// --- Page ----------------------------------------------------------------------

// headings: the `##` anchors of a doc page, for its section nav.
// overviewPath: the Overview in the page's language (`/`, `/pt-br/`, `/es/`).
export function Page({ page = PAGES[0], locale, locales, t, releases, content, plugin, delivered, icons = [], headings = [], overviewPath = "/" }) {
	const overview = page.id === "overview";
	return (
		<>
			<Header locales={locales} t={t} home={overviewPath} current={overview ? locale : null} />
			<main id="top" className={overview ? "home" : "doc"}>
				{overview ? (
					<Overview locale={locale} t={t} releases={releases} plugin={plugin} delivered={delivered} />
				) : (
					<DocPage page={page} t={t} releases={releases} content={content} plugin={plugin} icons={icons} headings={headings} />
				)}
			</main>
			<Footer locale={locale} t={t} home={overviewPath} releases={releases} />
		</>
	);
}
