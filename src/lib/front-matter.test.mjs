import assert from "node:assert/strict";
import { test } from "node:test";
import { withoutFrontMatter } from "./front-matter.mjs";

test("withoutFrontMatter drops the block at the top and keeps the page", () => {
  assert.equal(withoutFrontMatter('---\nagent:\n  method: "GET"\n---\n\n# Page\n\nText.\n'), "# Page\n\nText.\n");
});

test("withoutFrontMatter leaves markdown without front matter, and later rules, alone", () => {
  assert.equal(withoutFrontMatter("# Page\n\n---\n\nAfter a rule.\n"), "# Page\n\n---\n\nAfter a rule.\n");
});
