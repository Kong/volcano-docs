// The search an agent runs at /.well-known/search instead of crawling the site
// page by page. It answers in markdown with the best pages and the sections of
// each that matched, and links each page's .md so the agent can read the rest.
// The layout follows Cloudflare's Search for Agents
// (https://developers.cloudflare.com/ai-search/how-to/search-for-agents/), so
// agents written against it read this one too.
//
// The index is its own, not the one behind the search dialog: one document per
// page section, ranked by Orama with the page title and the section heading
// weighted above the text. Ranking Fumadocs' per-paragraph index by page put
// unrelated pages first.

import { create, insertMultiple, search } from "@orama/orama";

export const SEARCH_PATH = "/.well-known/search";

export const MAX_QUERY_LENGTH = 256;
export const MAX_PAGES = 8;
export const MAX_SECTIONS_PER_PAGE = 3;
export const MAX_SECTION_LENGTH = 600;

const MAX_HITS = 400;
const BOOST = { title: 3, heading: 2, description: 1.5 };

// Question words carry no topic, and in a natural-language question they
// outnumber the words that do.
const STOP_WORDS = (
  "a an and are as at be by can could do does for from has have how i if in is it its me my of on or " +
  "should so that the their them then there these this to use used using want was we what when where " +
  "which who why will with would you your"
).split(" ");

export const AGENT_SEARCH_INSTRUCTIONS =
  "Use this search API to find Volcano documentation, blog posts, and cookbook recipes with keywords or a natural-language question, instead of crawling individual pages. Results are markdown: the best-matching pages with the sections that matched, and a link to each page's full markdown.";

export const AGENT_SEARCH_DOCUMENTATION_PATH = "/docs/cli/docs-search#search-from-an-agent-over-http";

/**
 * How a page tells an agent about the search: Cloudflare's four `agent:`
 * fields, absolute so they still work once copied out of the page.
 *
 * @param {(path: string) => string} absoluteUrl
 */
export function agentSearchFields(absoluteUrl) {
  return {
    instructions: AGENT_SEARCH_INSTRUCTIONS,
    endpoint: `${absoluteUrl(SEARCH_PATH)}?q={query}`,
    method: "GET",
    documentation: absoluteUrl(AGENT_SEARCH_DOCUMENTATION_PATH),
  };
}

/**
 * The fields as `<meta name="agent:…">` tags, in the shape of Next.js
 * `metadata.other`.
 *
 * @param {ReturnType<typeof agentSearchFields>} fields
 */
export function agentMetaTags(fields) {
  return Object.fromEntries(Object.entries(fields).map(([key, value]) => [`agent:${key}`, value]));
}

/**
 * The fields as YAML front matter for a markdown page. JSON strings are valid
 * YAML double-quoted scalars.
 *
 * @param {ReturnType<typeof agentSearchFields>} fields
 */
export function agentFrontMatter(fields) {
  const lines = Object.entries(fields).map(([key, value]) => `  ${key}: ${JSON.stringify(value)}`);
  return `---\nagent:\n${lines.join("\n")}\n---\n\n`;
}

/**
 * The query a request asks for, or an error to answer with.
 *
 * @param {URL} url
 * @returns {{ query: string } | { error: string }}
 */
export function parseSearchQuery(url) {
  const query = (url.searchParams.get("q") ?? "").replace(/\s+/g, " ").trim();
  if (query === "") return { error: `Pass a query in the q parameter, such as ${SEARCH_PATH}?q=durable+functions.` };
  if (query.length > MAX_QUERY_LENGTH) {
    return { error: `The query is longer than ${MAX_QUERY_LENGTH} characters. Send a shorter one.` };
  }
  return { query };
}

/**
 * @typedef {{ url: string, title: string, description?: string }} SearchPage
 * @typedef {{ headings: { id: string, content: string }[], contents: { heading?: string, content: string }[] }} StructuredData
 */

/**
 * One document per page section: the text before the first heading, then
 * each heading with the text under it. A page's first document also carries
 * its description, searched as its own field.
 *
 * @param {SearchPage} page
 * @param {StructuredData} structuredData
 */
export function pageSections(page, structuredData) {
  const sections = new Map([["", { heading: "", content: [] }]]);
  for (const heading of structuredData.headings) sections.set(heading.id, { heading: heading.content, content: [] });
  for (const { heading, content } of structuredData.contents) {
    const section = sections.get(heading ?? "") ?? sections.get("");
    section.content.push(content);
  }
  return [...sections].map(([id, section]) => {
    const document = {
      page: page.url,
      url: page.url,
      title: page.title,
      description: page.description ?? "",
      heading: section.heading,
      content: section.content.join("\n\n"),
    };
    if (id === "") return document;
    return { ...document, url: `${page.url}#${id}`, description: "" };
  });
}

/**
 * @param {{ page: SearchPage, structuredData: StructuredData }[]} pages
 */
export async function createSearchIndex(pages) {
  const db = create({
    schema: { page: "string", url: "string", title: "string", description: "string", heading: "string", content: "string" },
    components: { tokenizer: { stemming: true, stopWords: STOP_WORDS } },
  });
  await insertMultiple(db, pages.flatMap(({ page, structuredData }) => pageSections(page, structuredData)));
  return db;
}

/**
 * Pages ranked by their best section, with a little credit for each other
 * section that matched, and each page's matching sections best first.
 *
 * @param {Awaited<ReturnType<typeof createSearchIndex>>} db
 * @param {string} query
 */
export async function searchPages(db, query) {
  const { hits } = await search(db, {
    term: query,
    properties: ["title", "description", "heading", "content"],
    boost: BOOST,
    limit: MAX_HITS,
  });
  /** @type {Map<string, { url: string, best: number, total: number, sections: { url: string, heading: string, content: string }[] }>} */
  const pages = new Map();
  for (const { score, document } of hits) {
    let page = pages.get(document.page);
    if (!page) {
      page = { url: document.page, best: 0, total: 0, sections: [] };
      pages.set(document.page, page);
    }
    page.best = Math.max(page.best, score);
    page.total += score;
    if (document.content || document.heading) {
      page.sections.push({ url: document.url, heading: document.heading, content: document.content });
    }
  }
  return [...pages.values()]
    .map((page) => ({ ...page, score: page.best + 0.1 * page.total }))
    .sort((a, b) => b.score - a.score)
    .slice(0, MAX_PAGES);
}

const NAMED_ENTITIES = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " };

/**
 * Fumadocs keeps characters that are markdown syntax, such as `*`, as HTML
 * entities in its structured text.
 *
 * @param {string} text
 */
export function decodeEntities(text) {
  return text.replace(/&(#x[0-9a-f]+|#[0-9]+|[a-z]+);/gi, (entity, name) => {
    if (name[0] !== "#") return NAMED_ENTITIES[name.toLowerCase()] ?? entity;
    let code = parseInt(name.slice(1), 10);
    if (name[1] === "x" || name[1] === "X") code = parseInt(name.slice(2), 16);
    if (code > 0x10ffff) return entity;
    return String.fromCodePoint(code);
  });
}

/** @param {string} text */
function excerpt(text) {
  const flat = decodeEntities(text).replace(/\s+/g, " ").trim();
  if (flat.length <= MAX_SECTION_LENGTH) return flat;
  const cut = flat.slice(0, MAX_SECTION_LENGTH);
  return `${cut.slice(0, cut.lastIndexOf(" ") + 1 || MAX_SECTION_LENGTH).trimEnd()} …`;
}

/**
 * @param {{
 *   query: string,
 *   pages: Awaited<ReturnType<typeof searchPages>>,
 *   describePage: (url: string) => SearchPage | undefined,
 *   absoluteUrl: (path: string) => string,
 *   markdownUrl: (pageUrl: string) => string,
 * }} options
 */
export function renderSearchMarkdown({ query, pages, describePage, absoluteUrl, markdownUrl }) {
  const heading = `# Search results for: ${JSON.stringify(query)}\n\n`;
  const found = pages.flatMap((page) => {
    const info = describePage(page.url);
    if (!info) return [];
    return [{ ...page, info }];
  });
  if (found.length === 0) {
    return `${heading}No pages matched. Try other keywords, or read the list of every page at ${absoluteUrl("/docs/llms.txt")}.\n`;
  }

  const sections = found.map(({ url, score, info, sections: matched }) => {
    let section = `## ${info.title} (score: ${score.toFixed(3)})\n\nURL: ${absoluteUrl(url)}\nMarkdown: ${markdownUrl(url)}\n`;
    if (info.description) section += `\n${info.description}\n`;
    for (const match of matched.slice(0, MAX_SECTIONS_PER_PAGE)) {
      const text = excerpt(match.content);
      if (match.heading) section += `\nSection: [${decodeEntities(match.heading)}](${absoluteUrl(match.url)})\n`;
      if (text) section += `\n${text}\n`;
    }
    return section;
  });
  return `${heading}${sections.join("\n---\n\n")}`;
}
