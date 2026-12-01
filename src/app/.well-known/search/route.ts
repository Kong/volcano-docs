import type { StructuredData } from "fumadocs-core/mdx-plugins";
import { absoluteUrl, getPageMarkdown, markdownUrl } from "@/lib/agent-docs";
import { createSearchIndex, parseSearchQuery, renderSearchMarkdown, searchPages } from "@/lib/agent-search.mjs";
import { renderPageMarkdown } from "@/lib/page-markdown.mjs";
import { routeSlugs } from "@/lib/site-routes.mjs";
import { source } from "@/lib/source";

type Page = ReturnType<typeof source.getPages>[number];

// Docs change only on deploy, so a CDN can keep each query's answer.
const CACHE_CONTROL = "public, max-age=300, s-maxage=3600, stale-while-revalidate=86400";

async function pageStructuredData(page: Page): Promise<StructuredData> {
  const data = page.data as Page["data"] & {
    structuredData?: StructuredData | (() => Promise<StructuredData>);
  };
  let structuredData = data.structuredData;
  if (typeof structuredData === "function") structuredData = await structuredData();
  if (!structuredData) throw new Error(`agent search: no structured data for ${page.url}`);
  return structuredData;
}

// What the index needs from a page: the body of its .md version, which keeps
// the tables and code that Fumadocs' structured text drops, with links already
// pointing at absolute .md URLs, and its heading anchors.
async function pageSource(page: Page) {
  const info = { url: page.url, title: page.data.title ?? page.url, description: page.data.description };
  const markdown = await getPageMarkdown(page);
  if (markdown === null) throw new Error(`agent search: no markdown for ${page.url}`);
  const header = renderPageMarkdown({ title: page.data.title, description: page.data.description, raw: "" });
  const structuredData = await pageStructuredData(page);
  return {
    page: info,
    markdown: markdown.slice(header.length),
    headingIds: structuredData.headings.map((heading) => heading.id),
  };
}

// Built on the first search after a cold start, then reused.
let index: ReturnType<typeof createSearchIndex> | undefined;

function searchIndex() {
  index ??= Promise.all(source.getPages().map(pageSource)).then(createSearchIndex);
  // A failed build is retried by the next search rather than cached.
  index.catch(() => {
    index = undefined;
  });
  return index;
}

function describePage(url: string) {
  const page = source.getPage(routeSlugs(url));
  if (!page) return undefined;
  return { url, title: page.data.title ?? url, description: page.data.description };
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

  const pages = await searchPages(await searchIndex(), parsed.query);
  return markdown(renderSearchMarkdown({ query: parsed.query, pages, describePage, absoluteUrl, markdownUrl }));
}
