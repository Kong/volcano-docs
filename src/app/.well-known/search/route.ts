import { gunzipSync } from "node:zlib";
import {
  agentSearchIndexPath,
  createSearchIndex,
  loadSearchIndex,
  parseSearchQuery,
  renderSearchMarkdown,
  searchPages,
} from "@/lib/agent-search.mjs";
import { absoluteUrl, markdownUrl } from "@/lib/site-url";

// Docs change only on deploy, so a CDN can keep each query's answer.
const CACHE_CONTROL = "public, max-age=300, s-maxage=3600, stale-while-revalidate=86400";

// A published index loads in well under a second; past this, index the pages.
const INDEX_FETCH_TIMEOUT_MS = 5_000;

const INDEX_ID = process.env.AGENT_SEARCH_INDEX_ID ?? "";

async function fetchIndex(url: string) {
  const response = await fetch(url, { cache: "no-store", signal: AbortSignal.timeout(INDEX_FETCH_TIMEOUT_MS) });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  let body = Buffer.from(await response.arrayBuffer());
  // A server that sets Content-Encoding: gzip hands over the JSON already decoded.
  if (body[0] === 0x1f && body[1] === 0x8b) body = gunzipSync(body);
  return loadSearchIndex(JSON.parse(body.toString("utf8")), INDEX_ID);
}

// The build publishes the index, so a cold start downloads and loads it in a
// fraction of a second. Indexing every page here instead took most of a
// minute on a small production function. Nothing on this path imports the
// docs source. The file is fetched from the frontend answering this request,
// then from the site's configured address: staging's DOCS_SITE_URL does not
// serve the docs, and the request's own address is the frontend's.
async function fetchPublishedIndex(request: Request) {
  const path = agentSearchIndexPath(INDEX_ID);
  const urls = [...new Set([new URL(path, request.url).toString(), absoluteUrl(path)])];
  const failures = [];
  for (const url of urls) {
    try {
      return { ...(await fetchIndex(url)), source: "published" };
    } catch (error) {
      failures.push(`${url}: ${String(error)}`);
    }
  }
  throw new Error(failures.join("; "));
}

// Development has no published index, and a preview or a local run cannot
// reach its own on the public site, so they index the pages, slowly.
async function buildIndex() {
  const { agentSearchSources } = await import("@/lib/agent-search-sources");
  return { ...(await createSearchIndex(await agentSearchSources())), source: "built" };
}

async function loadIndex(request: Request) {
  if (process.env.NODE_ENV === "development") return buildIndex();
  try {
    return await fetchPublishedIndex(request);
  } catch (error) {
    console.error("agent search: the published index could not be loaded; indexing every page instead", error);
    return buildIndex();
  }
}

// Loaded on the first search after a cold start, then reused.
let index: ReturnType<typeof loadIndex> | undefined;

function searchIndex(request: Request) {
  index ??= loadIndex(request);
  // A failed load is retried by the next search rather than cached.
  index.catch(() => {
    index = undefined;
  });
  return index;
}

// Says whether the search loaded the published index or indexed the pages, so
// CI and the deploy smoke test can tell a fast cold start from the fallback.
const INDEX_SOURCE_HEADER = "X-Agent-Search-Index";

function markdown(body: string, status = 200, indexSource?: string): Response {
  const headers = new Headers({ "Content-Type": "text/markdown; charset=utf-8", "Cache-Control": CACHE_CONTROL });
  if (indexSource) headers.set(INDEX_SOURCE_HEADER, indexSource);
  return new Response(body, { status, headers });
}

export async function GET(request: Request): Promise<Response> {
  const parsed = parseSearchQuery(new URL(request.url));
  if ("error" in parsed) return markdown(`${parsed.error}\n`, 400);

  const loaded = await searchIndex(request);
  const pages = await searchPages(loaded, parsed.query);
  return markdown(
    renderSearchMarkdown({
      query: parsed.query,
      pages,
      describePage: (url: string) => loaded.pages.get(url),
      absoluteUrl,
      markdownUrl,
    }),
    200,
    loaded.source,
  );
}
