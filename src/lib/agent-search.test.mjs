import assert from "node:assert/strict";
import { test } from "node:test";
import yaml from "js-yaml";
import {
  MAX_PAGES,
  MAX_QUERY_LENGTH,
  MAX_SECTION_LENGTH,
  agentFrontMatter,
  agentMetaTags,
  agentSearchFields,
  agentSearchIndexOrigins,
  createSearchIndex,
  excerpt,
  loadSearchIndex,
  pageSections,
  parseSearchQuery,
  queryStems,
  renderSearchMarkdown,
  retryOnTimeout,
  saveSearchIndex,
  searchPages,
} from "./agent-search.mjs";

const SITE = "https://docs.example.test";

function query(q) {
  const url = new URL(`${SITE}/.well-known/search`);
  if (q !== undefined) url.searchParams.set("q", q);
  return parseSearchQuery(url);
}

const LOCKS = {
  page: { url: "/docs/locks", title: "Distributed locks", description: "Let one worker hold a lock." },
  markdown: "Locks keep two workers off the same job.\n\n## Renew a lock\n\nCall renew before the lease runs out.\n",
  headingIds: ["renew"],
};
const FUNCTIONS = {
  page: { url: "/docs/functions", title: "Functions", description: "Run code over HTTP." },
  markdown: "## Schedules\n\nA scheduled function can take a lock first.\n",
  headingIds: ["cron"],
};
const APPROVALS = {
  page: { url: "/blog/approvals", title: "Waiting for a person", description: "Durable approvals." },
  markdown: "A durable function waits for a human approval before it continues.\n",
  headingIds: [],
};
const SCRIPTING = {
  page: { url: "/docs/cli/scripting", title: "Scripts", description: "Run the CLI from scripts." },
  markdown: [
    "## Exit codes",
    "",
    "| Code | Meaning |",
    "| --- | --- |",
    "| `2` | Not signed in |",
    "| `3` | No project is selected |",
    "",
    "## Errors",
    "",
    "```json",
    '{ "code": "ownership_verification_required" }',
    "```",
  ].join("\n"),
  headingIds: ["exit-codes", "errors"],
};
const PAGES = [LOCKS, FUNCTIONS, APPROVALS, SCRIPTING];

function describePage(url) {
  return PAGES.find(({ page }) => page.url === url)?.page;
}

function render(q, pages) {
  return renderSearchMarkdown({
    query: q,
    pages,
    describePage,
    absoluteUrl: (path) => `${SITE}${path}`,
    markdownUrl: (path) => `${SITE}${path}.md`,
  });
}

async function urls(sources, q) {
  return (await searchPages(await createSearchIndex(sources), q)).map((page) => page.url);
}

test("parseSearchQuery collapses whitespace and refuses an empty or long query", () => {
  assert.deepEqual(query("  durable \n functions "), { query: "durable functions" });
  assert.match(query(undefined).error, /q parameter/);
  assert.match(query("   ").error, /q parameter/);
  assert.match(query("x".repeat(MAX_QUERY_LENGTH + 1)).error, /longer than/);
  assert.deepEqual(query("x".repeat(MAX_QUERY_LENGTH)), { query: "x".repeat(MAX_QUERY_LENGTH) });
});

test("pageSections splits at headings, anchors them, and keeps the description on the first", () => {
  const sections = pageSections(LOCKS);
  assert.deepEqual(
    sections.map(({ url, title, description, heading, content, code, markdown }) => ({
      url,
      title,
      description,
      heading,
      content,
      code,
      markdown,
    })),
    [
      {
        url: "/docs/locks",
        title: "Distributed locks",
        description: "Let one worker hold a lock.",
        heading: "",
        content: "Locks keep two workers off the same job.",
        code: "",
        markdown: "Locks keep two workers off the same job.",
      },
      {
        url: "/docs/locks#renew",
        title: "Distributed locks",
        description: "",
        heading: "Renew a lock",
        content: "Call renew before the lease runs out.",
        code: "",
        markdown: "Call renew before the lease runs out.",
      },
    ],
  );
  assert.ok(sections.every((section) => section.page === "/docs/locks"));
});

test("pageSections keeps tables in the text and code in its own field", () => {
  const [, exitCodes, errors] = pageSections(SCRIPTING);
  assert.match(exitCodes.content, /3 No project is selected/);
  assert.equal(errors.content, "");
  assert.match(errors.code, /ownership_verification_required/);
  assert.match(errors.markdown, /^```json\n/);
});

test("pageSections ignores headings inside code and makes anchors the page did not give", () => {
  const sections = pageSections({
    page: { url: "/docs/x", title: "X" },
    markdown: "```bash\n## not a heading\n```\n\n## What's `new`?\n\nText.",
    headingIds: [],
  });
  assert.deepEqual(
    sections.map((section) => section.url),
    ["/docs/x", "/docs/x#whats-new"],
  );
  assert.match(sections[0].code, /not a heading/);
});

test("pageSections anchors a page with an H1 in its body", () => {
  const sections = pageSections({
    page: { url: "/docs/example", title: "Example" },
    markdown: "# Example README\n\nIntro.\n\n## Setup\n\nRun it.",
    headingIds: ["example-readme", "setup"],
  });
  assert.deepEqual(
    sections.map((section) => section.url),
    ["/docs/example", "/docs/example#example-readme", "/docs/example#setup"],
  );
});

test("pageSections makes missing anchors the way github-slugger does", () => {
  const sections = pageSections({
    page: { url: "/docs/x", title: "X" },
    markdown: "## 🎯 Python data\n\n## Home (/)\n\n## Setup\n\n## Setup\n\n## The `run` [command](/cli)",
    headingIds: [],
  });
  assert.deepEqual(
    sections.slice(1).map((section) => section.url.split("#")[1]),
    ["-python-data", "home-", "setup", "setup-1", "the-run-command"],
  );
  assert.equal(sections.at(-1).heading, "The run command");
});

test("pageSections keeps a code fence of another kind inside a code block", () => {
  const sections = pageSections({
    page: { url: "/docs/x", title: "X" },
    markdown: "~~~markdown\n```\n## Not a heading\n```\n~~~\n\n## Real heading\n\nText.",
    headingIds: ["real-heading"],
  });
  assert.deepEqual(
    sections.map((section) => section.url),
    ["/docs/x", "/docs/x#real-heading"],
  );
});

test("searchPages ranks the page about a topic above one that mentions it", async () => {
  assert.deepEqual(await urls(PAGES, "lock"), ["/docs/locks", "/docs/functions"]);
});

test("searchPages does not rank a long page by its number of sections", async () => {
  // Every section of the long page matches only through the title it shares.
  // Unrelated pages give "sandbox" the weight of a rare word, as on the site.
  const others = Array.from({ length: 200 }, (_, i) => ({
    page: { url: `/docs/other-${i}`, title: `Other ${i}` },
    markdown: `Topic ${i} covers storage, queues, and email.`,
    headingIds: [],
  }));
  const filler = Array.from({ length: 40 }, (_, i) => `## Flag ${i}\n\nThe --flag-${i} option.`).join("\n\n");
  const long = { page: { url: "/docs/sandbox-cli", title: "Sandbox CLI" }, markdown: filler, headingIds: [] };
  const focused = {
    page: { url: "/docs/sandbox", title: "Sandbox overview" },
    markdown: "## Start a sandbox\n\nA sandbox runs one command in isolation.",
    headingIds: [],
  };
  assert.equal((await urls([...others, long, focused], "sandbox"))[0], "/docs/sandbox");
});

test("searchPages ignores question words", async () => {
  const chatter = {
    page: { url: "/docs/faq", title: "FAQ" },
    markdown: "How do I do it? What do I do? How do you do that?",
    headingIds: [],
  };
  assert.deepEqual(await urls([...PAGES, chatter], "How do I do what you do?"), []);
  assert.equal((await urls([...PAGES, chatter], "How do I wait for a human approval?"))[0], "/blog/approvals");
});

test("searchPages matches whole words, in any form", async () => {
  const codex = { page: { url: "/docs/codex", title: "Codex" }, markdown: "Use Codex with a client.", headingIds: [] };
  assert.deepEqual(await urls([codex], "code cli"), []);
  assert.deepEqual(await urls([codex], "clients"), ["/docs/codex"]);
});

test("searchPages finds hyphenated words and possessives by their parts", async () => {
  const rls = {
    page: { url: "/docs/rls", title: "Row-Level Security" },
    markdown: "Each project's policies decide who can sign-in.",
    headingIds: [],
  };
  assert.deepEqual(await urls([rls], "row level"), ["/docs/rls"]);
  assert.deepEqual(await urls([rls], "project policies"), ["/docs/rls"]);
  assert.deepEqual(await urls([rls], "sign in"), ["/docs/rls"]);
});

test("searchPages finds facts in tables and identifiers in code", async () => {
  assert.equal((await urls(PAGES, "exit code 3"))[0], "/docs/cli/scripting");
  assert.equal((await urls(PAGES, "ownership_verification_required"))[0], "/docs/cli/scripting");
});

test("searchPages returns at most MAX_PAGES pages", async () => {
  const many = Array.from({ length: MAX_PAGES + 3 }, (_, i) => ({
    page: { url: `/docs/p${i}`, title: `Page ${i}` },
    markdown: "storage bucket",
    headingIds: [],
  }));
  assert.equal((await urls(many, "storage")).length, MAX_PAGES);
});

test("searchPages drops Orama's word cache once it outgrows its limit", async () => {
  const index = await createSearchIndex(PAGES);
  const cache = index.db.tokenizer.normalizationCache;
  await searchPages({ ...index, cacheLimit: cache.size + 1 }, "alpha beta gamma");
  assert.equal(cache.size, 0);
});

test("excerpt shows the part of a section the query matches", () => {
  const filler = Array.from({ length: 40 }, (_, i) => `Line ${i} says nothing much.`);
  const markdown = [...filler, "The lease lasts thirty seconds.", ...filler].join("\n");
  const text = excerpt(markdown, queryStems("lease"));
  assert.match(text, /The lease lasts thirty seconds\./);
  assert.ok(text.startsWith("…\n\n") && text.endsWith("\n\n…"));
  assert.ok(text.length <= MAX_SECTION_LENGTH + 10);
});

test("excerpt keeps a table's header and closes a code block it cuts", () => {
  const rows = Array.from({ length: 40 }, (_, i) => `| \`${i}\` | Meaning ${i} |`);
  const table = excerpt(["| Code | Meaning |", "| --- | --- |", ...rows].join("\n"), queryStems("Meaning 30"));
  assert.match(table, /\| Code \| Meaning \|\n\| --- \| --- \|\n/);

  const code = Array.from({ length: 60 }, (_, i) => `echo step ${i}`);
  const block = excerpt(["```bash", ...code, "```", "After."].join("\n"), queryStems("step 50"));
  assert.match(block, /^…\n\n```bash\n/);
  assert.equal(block.match(/```/g).length % 2, 0);
});

test("excerpt matches lines by the index's stems, not by letters", () => {
  const filler = Array.from({ length: 40 }, (_, i) => `Line ${i} throws an arrow at a rapid target.`);
  const markdown = [...filler, "Each policy approves one library.", ...filler].join("\n");
  assert.match(excerpt(markdown, queryStems("policies approving libraries")), /Each policy approves one library\./);
  assert.deepEqual(queryStems("How do I approve approvals?"), ["approv"]);
});

test("excerpt gives a table its header when the window starts on the separator", () => {
  // The header row is too long to grow the window into, so the window starts
  // on the separator row.
  const header = `| Name ${"padding ".repeat(60)}| Value |`;
  const rows = Array.from({ length: 30 }, (_, i) => `| row ${i} | value ${i} |`);
  const text = excerpt(["Intro.", "", header, "|---|---|", ...rows].join("\n"), queryStems("row 0"));
  assert.ok(text.includes(`${header}\n|---|---|\n| row 0 |`), text.slice(0, 120));
});

test("excerpt counts a table's header in its budget", () => {
  const wide = `| ${"Header ".repeat(40)}|`;
  const rows = Array.from({ length: 30 }, (_, i) => `| target row ${i} ${"cell ".repeat(10)}|`);
  const text = excerpt([wide, "|---|", ...rows].join("\n"), queryStems("target row 20"));
  assert.match(text, /^…\n\n\| Header/);
  assert.ok(text.length <= MAX_SECTION_LENGTH + 20, `excerpt is ${text.length} characters`);
});

test("excerpt keeps a long code line inside its block and a long row under its header", () => {
  const code = ["```bash", `# target ${"a ".repeat(600)}`, "```"].join("\n");
  assert.match(excerpt(code, queryStems("target")), /^```bash\n# target .* …\n```$/s);
  const table = ["| Key | Meaning |", "|---|---|", `| target | ${"word ".repeat(300)}|`].join("\n");
  assert.match(excerpt(table, queryStems("target")), /^\| Key \| Meaning \|\n\|---\|---\|\n\| target /);
});

test("excerpt leaves out a fence that would open an empty code block", () => {
  const prose = Array.from({ length: 12 }, () => "Volcano hosts the server for you.").join("\n");
  const markdown = `${prose}\n\`\`\`text\n${"x".repeat(MAX_SECTION_LENGTH)}\n\`\`\``;
  assert.doesNotMatch(excerpt(markdown, queryStems("server")), /```/);
});

test("excerpt cuts a long line around the match, at a word if it can", () => {
  const line = `${"word ".repeat(200)}needle ${"word ".repeat(200)}`;
  const text = excerpt(line, queryStems("needle"));
  assert.match(text, /^… word .*needle.* …$/);
  assert.ok(text.length <= MAX_SECTION_LENGTH + 4);
  assert.match(excerpt(`y ${"x".repeat(MAX_SECTION_LENGTH + 100)}`, queryStems("x")), /^y x{10}/);
});

test("renderSearchMarkdown lists each page with its links, opening, and matching sections", async () => {
  const markdown = render("renew lock", await searchPages(await createSearchIndex(PAGES), "renew lock"));
  assert.match(markdown, /^# Search results for: "renew lock"\n\n## Distributed locks \(score: \d+\.\d{3}\)\n/);
  assert.match(
    markdown,
    new RegExp(`URL: ${SITE}/docs/locks\nMarkdown: ${SITE}/docs/locks.md\n\nLet one worker hold a lock.\n\nLocks keep two workers off the same job.\n`),
  );
  assert.match(markdown, new RegExp(`Section: \\[Renew a lock\\]\\(${SITE}/docs/locks#renew\\)\n\nCall renew before the lease runs out.\n`));
  assert.match(markdown, /\n---\n\n## Functions/);
});

test("renderSearchMarkdown does not repeat a description the page opens with", () => {
  const markdown = render("x", [
    {
      url: "/docs/locks",
      score: 1,
      opening: "Let one worker hold a lock.\n\nLocks keep two workers off the same job.",
      sections: [],
    },
  ]);
  assert.equal(markdown.match(/Let one worker hold a lock\./g).length, 1);
  assert.match(markdown, /Locks keep two workers off the same job\./);
});

test("renderSearchMarkdown escapes brackets in a section link", () => {
  const markdown = render("x", [
    { url: "/docs/locks", score: 1, opening: "", sections: [{ url: "/docs/locks#a", heading: "Arrays [] and \\", markdown: "" }] },
  ]);
  assert.match(markdown, /Section: \[Arrays \\\[\\\] and \\\\\]\(/);
});

test("renderSearchMarkdown says why nothing matched", () => {
  const llms = `${SITE}/docs/llms.txt`;
  assert.equal(
    render("zzz", [{ url: "/docs/removed", score: 1, opening: "", sections: [] }]),
    `# Search results for: "zzz"\n\nNo pages matched. Try other keywords, or read the list of every page at ${llms}.\n`,
  );
  assert.match(render("how do I", []), /only common words/);
});

test("agentSearchFields points at this site's search and its documentation", () => {
  const fields = agentSearchFields((path) => `${SITE}${path}`);
  assert.equal(fields.endpoint, `${SITE}/.well-known/search?q={query}`);
  assert.equal(fields.method, "GET");
  assert.match(fields.documentation, new RegExp(`^${SITE}/docs/`));
  assert.deepEqual(Object.keys(agentMetaTags(fields)), [
    "agent:instructions",
    "agent:endpoint",
    "agent:method",
    "agent:documentation",
  ]);
});

test("agentFrontMatter writes the fields as quoted YAML under agent", () => {
  const frontMatter = agentFrontMatter({ instructions: 'Say "hi": now', endpoint: "e", method: "GET", documentation: "d" });
  assert.equal(
    frontMatter,
    '---\nagent:\n  instructions: "Say \\"hi\\": now"\n  endpoint: "e"\n  method: "GET"\n  documentation: "d"\n---\n\n',
  );
  const fields = agentSearchFields((path) => `${SITE}${path}`);
  assert.deepEqual(yaml.load(agentFrontMatter(fields).split("---\n")[1]), { agent: fields });
});

test("a saved index, loaded again, answers as the one built from the pages", async () => {
  const built = await createSearchIndex(PAGES);
  const loaded = loadSearchIndex(JSON.parse(JSON.stringify(saveSearchIndex(built, "build-1"))), "build-1");
  for (const query of ["lock", "exit code 3", "ownership_verification_required", "How do I wait for a human approval?"]) {
    assert.deepEqual(await searchPages(loaded, query), await searchPages(built, query), query);
  }
  assert.deepEqual(loaded.pages.get("/docs/locks"), LOCKS.page);
  assert.equal(loaded.openings.get("/docs/locks"), "Locks keep two workers off the same job.");
});

test("saveSearchIndex keeps only the fields a search reads, without touching the live index", async () => {
  const built = await createSearchIndex(PAGES);
  const before = await searchPages(built, "lock");
  const saved = saveSearchIndex(built, "build-1");
  for (const doc of Object.values(saved.orama.docs.docs)) {
    assert.deepEqual(Object.keys(doc).sort(), ["heading", "markdown", "page", "url"]);
  }
  assert.equal(saved.orama.sorting.enabled, false);
  assert.deepEqual(await searchPages(built, "lock"), before);
  assert.ok(Object.values(built.db.data.docs.docs).every((doc) => "content" in doc));
});

test("loadSearchIndex refuses an index another build published", async () => {
  const saved = saveSearchIndex(await createSearchIndex(PAGES), "build-1");
  assert.throws(() => loadSearchIndex(saved, "build-2"), /build-1, not this build's build-2/);
  assert.throws(() => loadSearchIndex(undefined, "build-2"), /undefined, not this build's build-2/);
});

test("agentSearchIndexOrigins downloads only from addresses the deployment sets, or this machine", () => {
  const siteUrl = "https://volcano.dev";
  const frontendUrl = "https://abc.frontends.volcano.run/";
  assert.deepEqual(agentSearchIndexOrigins({ requestUrl: "https://attacker.example/.well-known/search?q=x", frontendUrl, siteUrl }), [
    "https://abc.frontends.volcano.run",
    "https://volcano.dev",
  ]);
  assert.deepEqual(agentSearchIndexOrigins({ requestUrl: "https://attacker.example/.well-known/search", frontendUrl: "", siteUrl }), [
    "https://volcano.dev",
  ]);
  for (const local of ["http://localhost:3000", "http://127.0.0.1:3000", "http://[::1]:3000", "http://0.0.0.0:3000"]) {
    assert.deepEqual(agentSearchIndexOrigins({ requestUrl: `${local}/.well-known/search`, siteUrl }), [local, siteUrl]);
  }
});

test("retryOnTimeout downloads the index again after a timeout", async () => {
  const failures = [];
  let calls = 0;
  async function load() {
    calls++;
    if (calls === 1) throw new DOMException("The operation was aborted due to timeout", "TimeoutError");
    return "index";
  }
  assert.equal(await retryOnTimeout(load, (error, attempt) => failures.push(attempt)), "index");
  assert.equal(calls, 2);
  assert.deepEqual(failures, [1]);
});

test("retryOnTimeout gives up after its attempts, and at once on any other error", async () => {
  const timeouts = [];
  async function timesOut() {
    throw new DOMException("The operation was aborted due to timeout", "TimeoutError");
  }
  await assert.rejects(retryOnTimeout(timesOut, (error, attempt) => timeouts.push(attempt)), { name: "TimeoutError" });
  assert.deepEqual(timeouts, [1, 2]);

  const others = [];
  async function notFound() {
    throw new Error("HTTP 404");
  }
  await assert.rejects(retryOnTimeout(notFound, (error, attempt) => others.push(attempt)), /HTTP 404/);
  assert.deepEqual(others, [1]);
});
