#!/usr/bin/env node
// Publishes the agent search index that the build prerendered
// (src/app/api/agent-search-index) into public/, gzip-compressed, so it deploys
// as a static asset. The search route at /.well-known/search downloads and
// loads it on a cold start instead of indexing every page. Then proves the
// published file loads and answers a real query, so a broken index fails the
// build rather than every cold start.
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import { AGENT_SEARCH_INDEX_PATH, loadSearchIndex, searchPages } from "../src/lib/agent-search.mjs";

// The index was 3.4 MB gzip (15.6 MB JSON) when this was set. A cold start downloads,
// decompresses, and parses it on a function with as little as 128 MB of
// memory, so past this point shrink the index rather than raise the budget.
const GZIP_SIZE_BUDGET = 6_000_000;
const query = "durable approvals";
const expectedUrl = "/docs/platform/functions/durable-approvals";

const source = path.join(".next", "server", "app", "api", "agent-search-index.body");
const dest = path.join("public", AGENT_SEARCH_INDEX_PATH.replace(/^\//, ""));

if (!fs.existsSync(source)) {
  console.error(`emit-agent-search-index: ${source} not found. Run "next build" first so the static index route is generated.`);
  process.exit(1);
}

const json = fs.readFileSync(source);
const gzip = zlib.gzipSync(json, { level: zlib.constants.Z_BEST_COMPRESSION });
fs.mkdirSync(path.dirname(dest), { recursive: true });
fs.writeFileSync(dest, gzip);
console.log(`emit-agent-search-index: wrote ${dest} (${gzip.length} bytes gzip, ${json.length} bytes JSON)`);

if (gzip.length > GZIP_SIZE_BUDGET) {
  console.error(`emit-agent-search-index: ${dest} is ${gzip.length} bytes gzip, over the ${GZIP_SIZE_BUDGET}-byte budget.`);
  process.exit(1);
}

const index = loadSearchIndex(JSON.parse(zlib.gunzipSync(fs.readFileSync(dest))));
const [best] = await searchPages(index, query);
if (best?.url !== expectedUrl || !index.pages.has(expectedUrl)) {
  console.error(`emit-agent-search-index: query "${query}" found ${best?.url} first, not ${expectedUrl}.`);
  process.exit(1);
}
console.log(`emit-agent-search-index: query "${query}" found ${expectedUrl} first (${index.pages.size} pages)`);
