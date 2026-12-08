import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { agentSearchIndexId } from "./agent-search-index-id.mjs";

const INPUT_FILES = [
  "content/docs/a.md",
  "next.config.ts",
  "pnpm-lock.yaml",
  "scripts/relocated-index.mjs",
  "source.config.ts",
  "src/lib/agent-search.mjs",
  "src/lib/content-visibility.mjs",
];

function tree() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "agent-search-index-id-"));
  for (const file of [...INPUT_FILES, "README.md"]) {
    fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
    fs.writeFileSync(path.join(root, file), `${file}\n`);
  }
  return root;
}

function withTrees(count, check) {
  const roots = Array.from({ length: count }, tree);
  try {
    check(...roots);
  } finally {
    for (const root of roots) fs.rmSync(root, { recursive: true, force: true });
  }
}

test("agentSearchIndexId is the same for the same sources", () => {
  withTrees(2, (root, other) => {
    assert.match(agentSearchIndexId(root), /^[0-9a-f]{16}$/);
    assert.equal(agentSearchIndexId(root), agentSearchIndexId(root));
    fs.writeFileSync(path.join(root, "README.md"), "unrelated\n");
    assert.equal(agentSearchIndexId(root), agentSearchIndexId(other));
  });
});

test("agentSearchIndexId changes with any page, any of the site's code, or a new file", () => {
  withTrees(1, (root) => {
    let previous = agentSearchIndexId(root);
    function assertChanged(change) {
      change();
      const id = agentSearchIndexId(root);
      assert.notEqual(id, previous);
      previous = id;
    }
    for (const file of INPUT_FILES) {
      assertChanged(() => fs.writeFileSync(path.join(root, file), "changed\n"));
    }
    assertChanged(() => fs.writeFileSync(path.join(root, "content/docs/b.md"), "new page\n"));
    assertChanged(() => fs.writeFileSync(path.join(root, "src/lib/new-module.mjs"), "new module\n"));
  });
});

test("agentSearchIndexId changes with the site address the index's links use", () => {
  withTrees(1, (root) => {
    const saved = process.env.DOCS_SITE_URL;
    try {
      process.env.DOCS_SITE_URL = "https://volcano.dev";
      const production = agentSearchIndexId(root);
      process.env.DOCS_SITE_URL = "https://staging.volcano.dev";
      assert.notEqual(agentSearchIndexId(root), production);
    } finally {
      if (saved === undefined) delete process.env.DOCS_SITE_URL;
      else process.env.DOCS_SITE_URL = saved;
    }
  });
});
