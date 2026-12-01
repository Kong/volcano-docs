import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { agentSearchIndexId } from "./agent-search-index-id.mjs";

const INPUT_FILES = [
  "pnpm-lock.yaml",
  "src/lib/agent-docs.ts",
  "src/lib/agent-search.mjs",
  "src/lib/agent-search-sources.ts",
  "src/lib/page-markdown.mjs",
  "src/lib/relative-md-href.mjs",
  "src/lib/site-routes.mjs",
  "src/lib/source.ts",
  "source.config.ts",
];

function tree() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "agent-search-index-id-"));
  for (const file of [...INPUT_FILES, "content/docs/a.md", "README.md"]) {
    fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
    fs.writeFileSync(path.join(root, file), `${file}\n`);
  }
  return root;
}

test("agentSearchIndexId is the same for the same sources", () => {
  const root = tree();
  try {
    assert.match(agentSearchIndexId(root), /^[0-9a-f]{16}$/);
    assert.equal(agentSearchIndexId(root), agentSearchIndexId(root));
    fs.writeFileSync(path.join(root, "README.md"), "unrelated\n");
    assert.equal(agentSearchIndexId(root), agentSearchIndexId(tree()));
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("agentSearchIndexId changes with a page or the code that indexes it", () => {
  const root = tree();
  try {
    const before = agentSearchIndexId(root);
    fs.writeFileSync(path.join(root, "content/docs/a.md"), "changed\n");
    const afterPage = agentSearchIndexId(root);
    assert.notEqual(afterPage, before);
    fs.writeFileSync(path.join(root, "src/lib/agent-search.mjs"), "changed\n");
    assert.notEqual(agentSearchIndexId(root), afterPage);
    fs.writeFileSync(path.join(root, "content/docs/b.md"), "new page\n");
    assert.notEqual(agentSearchIndexId(root), afterPage);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
