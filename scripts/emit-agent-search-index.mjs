#!/usr/bin/env node
// Publishes the agent search index that the build prerendered
// (src/app/api/agent-search-index) into public/, gzip-compressed, so it deploys
// as a static asset. The search route at /.well-known/search downloads and
// loads it on a cold start instead of indexing every page. Then proves the
// published file loads and answers, so a broken index fails the build rather
// than every cold start. How well it ranks is eval-agent-search.mjs's job, so
// the check holds whatever pages are added, moved, or renamed.
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import { AGENT_SEARCH_INDEX_DIR, agentSearchIndexPath, loadSearchIndex, searchPages } from "../src/lib/agent-search.mjs";
import { agentSearchIndexId } from "../src/lib/agent-search-index-id.mjs";

// The index was 2.5 MB gzip (12.6 MB JSON) when this was set. A cold start downloads,
// decompresses, and parses it on a function with as little as 128 MB of
// memory, so past this point shrink the index rather than raise the budget.
const GZIP_SIZE_BUDGET = 6_000_000;

const source = path.join(".next", "server", "app", "api", "agent-search-index.body");

if (!fs.existsSync(source)) {
  console.error(`emit-agent-search-index: ${source} not found. Run "next build" first so the static index route is generated.`);
  process.exit(1);
}

const json = fs.readFileSync(source);
// The id the build fixed into the search route; a source change since the
// build would make this differ, and the route would never load the file.
const id = agentSearchIndexId();
if (JSON.parse(json).id !== id) {
  console.error(`emit-agent-search-index: the built index is ${JSON.parse(json).id}, but the sources now hash to ${id}. Rebuild.`);
  process.exit(1);
}
// Earlier builds' indexes have other names; publish only this one.
const dir = path.join("public", AGENT_SEARCH_INDEX_DIR.replace(/^\//, ""));
fs.rmSync(dir, { recursive: true, force: true });
const dest = path.join("public", agentSearchIndexPath(id).replace(/^\//, ""));
const gzip = zlib.gzipSync(json, { level: zlib.constants.Z_BEST_COMPRESSION });
fs.mkdirSync(path.dirname(dest), { recursive: true });
fs.writeFileSync(dest, gzip);
console.log(`emit-agent-search-index: wrote ${dest} (${gzip.length} bytes gzip, ${json.length} bytes JSON)`);

if (gzip.length > GZIP_SIZE_BUDGET) {
  console.error(`emit-agent-search-index: ${dest} is ${gzip.length} bytes gzip, over the ${GZIP_SIZE_BUDGET}-byte budget.`);
  process.exit(1);
}

const index = loadSearchIndex(JSON.parse(zlib.gunzipSync(fs.readFileSync(dest))), id);
// A page's own title finds it.
const [page] = index.pages.values();
const found = await searchPages(index, page?.title ?? "");
if (!page || !found.some((result) => result.url === page.url)) {
  console.error(`emit-agent-search-index: searching for "${page?.title}" did not find ${page?.url}.`);
  process.exit(1);
}
console.log(`emit-agent-search-index: searching for "${page.title}" found ${page.url} (${index.pages.size} pages)`);
