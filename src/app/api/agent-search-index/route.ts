import { createSearchIndex, saveSearchIndex } from "@/lib/agent-search.mjs";
import { agentSearchSources } from "@/lib/agent-search-sources";

// Built once at build time. scripts/emit-agent-search-index.mjs publishes this
// body, gzip-compressed, at AGENT_SEARCH_INDEX_PATH, where the search route
// loads it on a cold start instead of indexing every page again.
export const revalidate = false;

export async function GET(): Promise<Response> {
  return Response.json(saveSearchIndex(await createSearchIndex(await agentSearchSources())));
}
