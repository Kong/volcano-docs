import assert from "node:assert/strict";
import { test } from "node:test";
import yaml from "js-yaml";
import {
  MAX_PAGES,
  MAX_QUERY_LENGTH,
  agentFrontMatter,
  agentMetaTags,
  agentSearchFields,
  createSearchIndex,
  decodeEntities,
  pageSections,
  parseSearchQuery,
  renderSearchMarkdown,
  searchPages,
} from "./agent-search.mjs";

const SITE = "https://docs.example.test";

function query(q) {
  const url = new URL(`${SITE}/.well-known/search`);
  if (q !== undefined) url.searchParams.set("q", q);
  return parseSearchQuery(url);
}

const PAGES = [
  {
    page: { url: "/docs/locks", title: "Distributed locks", description: "Let one worker hold a lock." },
    structuredData: {
      headings: [{ id: "renew", content: "Renew a lock" }],
      contents: [
        { content: "Locks keep two workers off the same job." },
        { heading: "renew", content: "Call renew before the lease runs out." },
      ],
    },
  },
  {
    page: { url: "/docs/functions", title: "Functions", description: "Run code over HTTP." },
    structuredData: {
      headings: [{ id: "cron", content: "Schedules" }],
      contents: [{ heading: "cron", content: "A scheduled function can take a lock first." }],
    },
  },
  {
    page: { url: "/blog/approvals", title: "Waiting for a person", description: "Durable approvals." },
    structuredData: {
      headings: [],
      contents: [{ content: "A durable function waits for a human approval before it continues." }],
    },
  },
];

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

test("parseSearchQuery collapses whitespace and refuses an empty or long query", () => {
  assert.deepEqual(query("  durable \n functions "), { query: "durable functions" });
  assert.match(query(undefined).error, /q parameter/);
  assert.match(query("   ").error, /q parameter/);
  assert.match(query("x".repeat(MAX_QUERY_LENGTH + 1)).error, /longer than/);
  assert.deepEqual(query("x".repeat(MAX_QUERY_LENGTH)), { query: "x".repeat(MAX_QUERY_LENGTH) });
});

test("pageSections splits a page at its headings and keeps the description on the first", () => {
  assert.deepEqual(pageSections(PAGES[0].page, PAGES[0].structuredData), [
    {
      page: "/docs/locks",
      url: "/docs/locks",
      title: "Distributed locks",
      description: "Let one worker hold a lock.",
      heading: "",
      content: "Locks keep two workers off the same job.",
    },
    {
      page: "/docs/locks",
      url: "/docs/locks#renew",
      title: "Distributed locks",
      description: "",
      heading: "Renew a lock",
      content: "Call renew before the lease runs out.",
    },
  ]);
});

test("pageSections files text under an unknown heading with the page's opening text", () => {
  const sections = pageSections(
    { url: "/docs/x", title: "X" },
    { headings: [], contents: [{ heading: "gone", content: "Orphan text." }] },
  );
  assert.equal(sections.length, 1);
  assert.equal(sections[0].content, "Orphan text.");
});

test("searchPages ranks the page about a topic above one that mentions it", async () => {
  const db = await createSearchIndex(PAGES);
  const pages = await searchPages(db, "lock");
  assert.deepEqual(
    pages.map((page) => page.url),
    ["/docs/locks", "/docs/functions"],
  );
  assert.ok(pages[0].score > pages[1].score);
});

test("searchPages ignores question words", async () => {
  const db = await createSearchIndex(PAGES);
  const pages = await searchPages(db, "How do I wait for a human approval?");
  assert.equal(pages[0].url, "/blog/approvals");
});

test("searchPages returns at most MAX_PAGES pages", async () => {
  const many = Array.from({ length: MAX_PAGES + 3 }, (_, i) => ({
    page: { url: `/docs/p${i}`, title: `Page ${i}` },
    structuredData: { headings: [], contents: [{ content: "storage bucket" }] },
  }));
  const pages = await searchPages(await createSearchIndex(many), "storage");
  assert.equal(pages.length, MAX_PAGES);
});

test("renderSearchMarkdown lists each page with its links and matching sections", async () => {
  const db = await createSearchIndex(PAGES);
  const markdown = render("renew lock", await searchPages(db, "renew lock"));
  assert.match(markdown, /^# Search results for: "renew lock"\n\n## Distributed locks \(score: \d+\.\d{3}\)\n/);
  assert.match(markdown, new RegExp(`URL: ${SITE}/docs/locks\nMarkdown: ${SITE}/docs/locks.md\n\nLet one worker hold a lock.\n`));
  assert.match(markdown, new RegExp(`Section: \\[Renew a lock\\]\\(${SITE}/docs/locks#renew\\)\n\nCall renew before the lease runs out.\n`));
  assert.match(markdown, /\n---\n\n## Functions/);
});

test("renderSearchMarkdown cuts a long section at a word", () => {
  const long = `${"word ".repeat(200)}end`;
  const markdown = render("word", [
    { url: "/docs/locks", score: 1, sections: [{ url: "/docs/locks", heading: "", content: long }] },
  ]);
  const text = markdown.split("\n").find((line) => line.startsWith("word"));
  assert.ok(text.endsWith("word …"));
  assert.ok(text.length <= 602);
});

test("renderSearchMarkdown skips pages it cannot describe and says when nothing matched", () => {
  const markdown = render("nothing", [{ url: "/docs/removed", score: 1, sections: [] }]);
  assert.equal(
    markdown,
    `# Search results for: "nothing"\n\nNo pages matched. Try other keywords, or read the list of every page at ${SITE}/docs/llms.txt.\n`,
  );
});

test("decodeEntities turns Fumadocs' entities back into characters", () => {
  assert.equal(decodeEntities("&#x2A;*bold**, a &lt;b&gt; &amp; &#42; &unknown; &#x110000;"), "**bold**, a <b> & * &unknown; &#x110000;");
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
