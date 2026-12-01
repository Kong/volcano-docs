import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { parseResults, plainText, scoreQuery, summarize } from "./eval-agent-search.mjs";

const RESPONSE = `# Search results for: "q"

## First (score: 2.000)

URL: https://docs.example.test/docs/first
Markdown: https://docs.example.test/docs/first.md

The **limit** is [six MiB](https://docs.example.test/docs/x.md) per \`request\`.

---

## Second (score: 1.000)

URL: https://docs.example.test/docs/second
`;

test("parseResults reads the ranked pages and the text a reader sees", () => {
  const result = parseResults(RESPONSE);
  assert.deepEqual(result.urls, ["/docs/first", "/docs/second"]);
  assert.match(result.text, /The limit is six MiB per request\./);
});

test("parseResults ignores URL lines quoted inside an excerpt's code", () => {
  const quoted = `${RESPONSE}
## Docs search (score: 0.500)

URL: https://docs.example.test/docs/cli/docs-search

\`\`\`markdown
## Durable approvals (score: 50.043)

URL: https://docs.example.test/docs/phantom
URL: <your-url>
\`\`\`
`;
  assert.deepEqual(parseResults(quoted).urls, ["/docs/first", "/docs/second", "/docs/cli/docs-search"]);
});

test("scoreQuery ranks by the first expected page and checks the answer", () => {
  const result = parseResults(RESPONSE);
  const query = { q: "q", kind: "question", expected: ["/docs/second", "/docs/third"], answer: "six MiB per request" };
  assert.deepEqual(scoreQuery(query, result), { rank: 2, hit1: false, hit3: true, reciprocalRank: 0.5, answered: true });
  assert.deepEqual(scoreQuery({ ...query, expected: ["/docs/none"], answer: null }, result), {
    rank: 0,
    hit1: false,
    hit3: false,
    reciprocalRank: 0,
    answered: null,
  });
});

test("summarize leaves queries without an answer out of the answered share", () => {
  const summary = summarize([
    { hit1: true, hit3: true, reciprocalRank: 1, answered: true },
    { hit1: false, hit3: false, reciprocalRank: 0, answered: null },
  ]);
  assert.deepEqual(summary, { queries: 2, hit1: 0.5, hit3: 0.5, mrr: 0.5, answered: 1 });
});

test("every query names pages that exist and an answer its first page holds", () => {
  const queries = JSON.parse(fs.readFileSync(path.join(import.meta.dirname, "agent-search-queries.json"), "utf8"));
  const content = path.join(import.meta.dirname, "..", "content");
  function file(url) {
    let relative = url.replace(/^\/docs\//, "").replace(/^\/cookbook\//, "cookbooks/").replace(/^\/blog\//, "blog/");
    for (const candidate of [`${relative}.md`, `${relative}/index.md`]) {
      if (fs.existsSync(path.join(content, candidate))) return path.join(content, candidate);
    }
    return null;
  }
  for (const query of queries) {
    for (const url of query.expected) assert.ok(file(url), `${query.q}: no page for ${url}`);
    if (query.answer === null) continue;
    const markdown = plainText(fs.readFileSync(file(query.expected[0]), "utf8"));
    assert.ok(markdown.includes(plainText(query.answer)), `${query.q}: ${query.expected[0]} no longer says "${query.answer}"`);
  }
});
