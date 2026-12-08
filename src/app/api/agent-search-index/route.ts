import { createSearchIndex, saveSearchIndex } from "@/lib/agent-search.mjs";
import { agentSearchSources } from "@/lib/agent-search-sources";

// Built once at build time. scripts/emit-agent-search-index.mjs publishes this
// body, gzip-compressed, at agentSearchIndexPath(its id), where the search
// route loads it on a cold start instead of indexing every page again.
export const revalidate = false;

export async function GET(): Promise<Response> {
  const index = await createSearchIndex(await agentSearchSources());
  return Response.json(saveSearchIndex(index, process.env.AGENT_SEARCH_INDEX_ID ?? ""));
}
