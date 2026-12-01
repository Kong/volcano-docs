import type { StructuredData } from "fumadocs-core/mdx-plugins";
import { getPageMarkdown } from "@/lib/agent-docs";
import { renderPageMarkdown } from "@/lib/page-markdown.mjs";
import { source } from "@/lib/source";

type Page = ReturnType<typeof source.getPages>[number];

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

/** Every page, as the agent search index takes it. */
export function agentSearchSources() {
  return Promise.all(source.getPages().map(pageSource));
}
