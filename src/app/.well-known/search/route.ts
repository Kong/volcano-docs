import { gunzipSync } from "node:zlib";
import {
  AGENT_SEARCH_INDEX_PATH,
  createSearchIndex,
  loadSearchIndex,
  parseSearchQuery,
  renderSearchMarkdown,
  searchPages,
} from "@/lib/agent-search.mjs";
import { absoluteUrl, markdownUrl } from "@/lib/site-url";

// Docs change only on deploy, so a CDN can keep each query's answer.
const CACHE_CONTROL = "public, max-age=300, s-maxage=3600, stale-while-revalidate=86400";

const INDEX_FETCH_TIMEOUT_MS = 20_000;

// The build publishes the index, so a cold start downloads and loads it in a
// fraction of a second. Indexing every page here instead took most of a
// minute on a small production function. Nothing on this path imports the
// docs source.
async function fetchBuiltIndex() {
  const response = await fetch(absoluteUrl(AGENT_SEARCH_INDEX_PATH), {
    cache: "no-store",
    signal: AbortSignal.timeout(INDEX_FETCH_TIMEOUT_MS),
  });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  let body = Buffer.from(await response.arrayBuffer());
  // A server that sets Content-Encoding: gzip hands over the JSON already decoded.
  if (body[0] === 0x1f && body[1] === 0x8b) body = gunzipSync(body);
  return loadSearchIndex(JSON.parse(body.toString("utf8")));
}

// Development has no published index, and a build that failed to publish one
// still answers, slowly.
async function buildIndex() {
  const { agentSearchSources } = await import("@/lib/agent-search-sources");
  return createSearchIndex(await agentSearchSources());
}

async function loadIndex() {
  if (process.env.NODE_ENV === "development") return buildIndex();
  try {
    return await fetchBuiltIndex();
  } catch (error) {
    console.error("agent search: the published index could not be loaded; indexing every page instead", error);
    return buildIndex();
  }
}

// Loaded on the first search after a cold start, then reused.
let index: ReturnType<typeof loadIndex> | undefined;

function searchIndex() {
  index ??= loadIndex();
  // A failed load is retried by the next search rather than cached.
  index.catch(() => {
    index = undefined;
  });
  return index;
}

function markdown(body: string, status = 200): Response {
  return new Response(body, {
    status,
    headers: { "Content-Type": "text/markdown; charset=utf-8", "Cache-Control": CACHE_CONTROL },
  });
}

export async function GET(request: Request): Promise<Response> {
  const parsed = parseSearchQuery(new URL(request.url));
  if ("error" in parsed) return markdown(`${parsed.error}\n`, 400);

  const loaded = await searchIndex();
  const pages = await searchPages(loaded, parsed.query);
  return markdown(
    renderSearchMarkdown({
      query: parsed.query,
      pages,
      describePage: (url: string) => loaded.pages.get(url),
      absoluteUrl,
      markdownUrl,
    }),
  );
}
