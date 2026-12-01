// The search an agent runs at /.well-known/search instead of crawling the site
// page by page. It answers in markdown with the best pages and the sections of
// each that matched, and links each page's .md so the agent can read the rest.
// The layout follows Cloudflare's Search for Agents
// (https://developers.cloudflare.com/ai-search/how-to/search-for-agents/), so
// agents written against it read this one too.
//
// The index is its own, not the one behind the search dialog: one document per
// page section of the page's markdown, ranked by Orama with the page title and
// the section heading weighted above the text. Fumadocs' index leaves out
// tables and code, where limits, error codes, and flags live, and ranking its
// per-paragraph entries by page put unrelated pages first.

import { components, create, insertMultiple, search } from "@orama/orama";

export const SEARCH_PATH = "/.well-known/search";

export const MAX_QUERY_LENGTH = 256;
export const MAX_PAGES = 8;
export const MAX_SECTIONS_PER_PAGE = 2;
export const MAX_SECTION_LENGTH = 600;
// A page's opening usually says what the page is about and defines its
// subject, so every result starts with it, kept short.
export const MAX_OPENING_LENGTH = 400;

const MAX_HITS = 400;
// Orama caches every word it has normalized, query words included, and never
// evicts them; a public endpoint sees endless distinct words.
const MAX_CACHED_QUERY_TOKENS = 10_000;
// Code is searched, for identifiers and flags, but weighs less than prose:
// an example's URLs and arguments repeat the topic's words without explaining it.
const BOOST = { title: 3, heading: 2, description: 1.5, code: 0.5 };

// Question words carry no topic, and in a natural-language question they
// outnumber the words that do.
const STOP_WORDS = (
  "a an and are as at be by can could do does for from has have how i if in is it its me my of on or " +
  "should so that the their them then there these this to use used uses using want was we what when where " +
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
 * @typedef {{ page: SearchPage, markdown: string, headingIds: string[] }} SearchSource
 *   `markdown` is the page's body as its .md version serves it, and
 *   `headingIds` are the anchors of its headings in order.
 */

const HEADING = /^#{2,6}\s+(.+?)\s*#*\s*$/;
const FENCE = /^\s*(```|~~~)/;

/** @param {string} line */
function isFence(line) {
  return FENCE.test(line);
}

/**
 * An anchor for a heading the page's own anchors do not cover, made the way
 * Fumadocs makes them.
 *
 * @param {string} text
 */
function slug(text) {
  return text
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s_-]/gu, "")
    .trim()
    .replace(/\s/g, "-");
}

/**
 * The words a search engine should see in a section: its text without link
 * targets and markdown punctuation. Tables and code stay in, since agents
 * look up limits, error codes, and flags.
 *
 * @param {string} markdown
 */
function searchableText(markdown) {
  return markdown
    .replace(/\]\([^)]*\)/g, "]")
    .replace(/[`*|#>[\]]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * One document per page section: the text before the first heading, then
 * each heading with the text under it, up to the next heading. A page's first
 * document also carries its description, searched as its own field.
 *
 * @param {SearchSource} source
 */
export function pageSections({ page, markdown, headingIds }) {
  const sections = [{ id: "", heading: "", lines: [], prose: [], code: [] }];
  let inFence = false;
  for (const line of markdown.split("\n")) {
    const fence = isFence(line);
    if (fence) inFence = !inFence;
    const heading = !inFence && HEADING.exec(line);
    if (heading) {
      sections.push({ id: "", heading: heading[1], lines: [], prose: [], code: [] });
      continue;
    }
    sections.at(-1).lines.push(line);
    if (inFence && !fence) sections.at(-1).code.push(line);
    if (!inFence && !fence) sections.at(-1).prose.push(line);
  }
  const headings = sections.slice(1);
  // Both lists come from the same source, so they line up unless a heading
  // is one Fumadocs does not anchor.
  const aligned = headingIds.length === headings.length;
  headings.forEach((section, index) => {
    section.id = slug(section.heading);
    if (aligned) section.id = headingIds[index];
  });

  return sections.map((section, index) => {
    const body = section.lines.join("\n").trim();
    const document = {
      page: page.url,
      url: page.url,
      title: page.title,
      description: page.description ?? "",
      heading: section.heading,
      content: searchableText(section.prose.join("\n")),
      code: searchableText(section.code.join("\n")),
      markdown: body,
    };
    if (index === 0) return document;
    return { ...document, url: `${page.url}#${section.id}`, description: "" };
  });
}

// Orama matches a query word as a prefix, so "code" also finds "codex" and
// "cli" finds "client": right for a search box that runs as you type, wrong for
// an agent that sends whole words. Ending every word with a character the
// tokenizer never keeps makes a match end where the word ends. Stemming still
// matches other forms of a word.
const WORD_END = "$";

function wholeWordTokenizer() {
  const tokenizer = components.tokenizer.createTokenizer({ stemming: true, stopWords: STOP_WORDS });
  const tokenize = tokenizer.tokenize;
  tokenizer.tokenize = (...args) => tokenize(...args).map((token) => token + WORD_END);
  return tokenizer;
}

/**
 * @param {SearchSource[]} sources
 */
export async function createSearchIndex(sources) {
  const db = create({
    // `page`, `url`, and `markdown` are stored with each document but not
    // indexed: nothing searches them.
    schema: {
      title: "string",
      description: "string",
      heading: "string",
      content: "string",
      code: "string",
    },
    components: { tokenizer: wholeWordTokenizer() },
  });
  const sections = sources.flatMap(pageSections);
  await insertMultiple(db, sections);
  const openings = new Map(sections.filter((section) => section.url === section.page).map((section) => [section.page, section.markdown]));
  return { db, openings, cacheLimit: db.tokenizer.normalizationCache.size + MAX_CACHED_QUERY_TOKENS };
}

// A page's score is its best section plus a little for the next few, so a
// page that covers a topic in depth edges out one that mentions it once, but
// a long page does not win on the number of sections alone.
const EXTRA_SECTIONS_COUNTED = 2;
const EXTRA_SECTION_WEIGHT = 0.1;

/**
 * Pages ranked by their best sections, each with its opening and its other
 * matching sections best first.
 *
 * @param {Awaited<ReturnType<typeof createSearchIndex>>} index
 * @param {string} query
 */
export async function searchPages({ db, openings, cacheLimit }, query) {
  const { hits } = await search(db, {
    term: query,
    properties: ["title", "description", "heading", "content", "code"],
    boost: BOOST,
    limit: MAX_HITS,
  });
  // The cache only saves recomputing a word, so dropping it is safe.
  if (db.tokenizer.normalizationCache.size > cacheLimit) db.tokenizer.normalizationCache.clear();
  /** @type {Map<string, { url: string, scores: number[], sections: { url: string, heading: string, markdown: string }[] }>} */
  const pages = new Map();
  for (const { score, document } of hits) {
    let page = pages.get(document.page);
    if (!page) {
      page = { url: document.page, scores: [], sections: [] };
      pages.set(document.page, page);
    }
    page.scores.push(score);
    if (document.url !== document.page) {
      page.sections.push({ url: document.url, heading: document.heading, markdown: document.markdown });
    }
  }
  return [...pages.values()]
    .map(({ url, scores, sections }) => {
      const extra = scores.slice(1, 1 + EXTRA_SECTIONS_COUNTED).reduce((sum, score) => sum + score, 0);
      return { url, opening: openings.get(url) ?? "", sections, score: scores[0] + EXTRA_SECTION_WEIGHT * extra };
    })
    .sort((a, b) => b.score - a.score)
    .slice(0, MAX_PAGES);
}

/**
 * The query's words, for finding where in a section they appear. A word
 * matches by its first few letters, so "approval" finds "approvals".
 *
 * @param {string} query
 */
export function queryStems(query) {
  const words = query.toLowerCase().split(/[^\p{L}\p{N}_-]+/u);
  return [...new Set(words.filter((word) => word.length > 1 && !STOP_WORDS.includes(word)))].map((word) =>
    word.slice(0, Math.max(3, word.length - 2)),
  );
}

/**
 * @param {string} line
 * @param {string[]} stems
 */
function matchCount(line, stems) {
  const lower = line.toLowerCase();
  return stems.filter((stem) => lower.includes(stem)).length;
}

/**
 * Which lines of a section are inside a code block, fences included.
 *
 * @param {string[]} lines
 */
function codeLines(lines) {
  let inFence = false;
  return lines.map((line) => {
    if (!isFence(line)) return inFence;
    inFence = !inFence;
    return true;
  });
}

/**
 * A long line cut to the budget around the first word of the query in it.
 *
 * @param {string} line
 * @param {string[]} stems
 */
function lineWindow(line, stems, budget) {
  const lower = line.toLowerCase();
  const found = stems.map((stem) => lower.indexOf(stem)).filter((index) => index >= 0);
  let at = 0;
  if (found.length > 0) at = Math.min(...found);
  let start = Math.max(0, at - Math.floor(budget / 3));
  if (start > 0) start = line.indexOf(" ", start) + 1;
  let end = Math.min(line.length, start + budget);
  // Cut at a word only if that keeps most of the window.
  const lastSpace = line.lastIndexOf(" ", end);
  if (end < line.length && lastSpace > start + budget / 2) end = lastSpace;
  let text = line.slice(start, end).trim();
  if (start > 0) text = `… ${text}`;
  if (end < line.length) text = `${text} …`;
  return text;
}

/**
 * The part of a section that best answers the query, at most about `budget`
 * characters: the line with the most query words, grown by its neighbours.
 * Prose beats code, which counts half. A table keeps its header row and a code
 * block its fences, so the excerpt is still valid markdown.
 *
 * @param {string} markdown
 * @param {string[]} stems
 * @param {number} [budget]
 */
export function excerpt(markdown, stems, budget = MAX_SECTION_LENGTH) {
  if (markdown.length <= budget) return markdown;
  const lines = markdown.split("\n");
  const inCode = codeLines(lines);
  const weights = lines.map((line, index) => matchCount(line, stems) / (inCode[index] ? 2 : 1));
  let best = 0;
  weights.forEach((weight, index) => {
    if (weight > weights[best]) best = index;
  });
  if (lines[best].length > budget) return lineWindow(lines[best], stems, budget);

  let start = best;
  let end = best + 1;
  let length = lines[best].length;
  let grew = true;
  while (grew) {
    grew = false;
    if (end < lines.length && length + lines[end].length + 1 <= budget) {
      length += lines[end].length + 1;
      end += 1;
      grew = true;
    }
    if (start > 0 && length + lines[start - 1].length + 1 <= budget) {
      start -= 1;
      length += lines[start].length + 1;
      grew = true;
    }
  }

  // A window that ends on the fence opening a block, or starts on the one
  // closing it, would show an empty code block; leave that fence out.
  let fencesBefore = lines.slice(0, start).filter(isFence).length;
  if (end - start > 1 && isFence(lines[start]) && fencesBefore % 2 === 1) {
    start += 1;
    fencesBefore += 1;
  }
  if (end - start > 1 && isFence(lines[end - 1]) && (fencesBefore + lines.slice(start, end).filter(isFence).length) % 2 === 1) {
    end -= 1;
  }

  const window = lines.slice(start, end);
  // A table row needs the table's header and separator rows above it.
  if (lines[start].startsWith("|") && start > 0 && lines[start - 1].startsWith("|")) {
    let header = start;
    while (header > 0 && lines[header - 1].startsWith("|")) header -= 1;
    if (header + 2 <= start) window.unshift(lines[header], lines[header + 1]);
  }
  // Reopen or close a code block the window starts or ends inside of.
  const endsInCode = (fencesBefore + window.filter(isFence).length) % 2 === 1;
  if (fencesBefore % 2 === 1) window.unshift("```");
  if (endsInCode) window.push("```");

  let text = window.join("\n").trim();
  if (start > 0) text = `…\n\n${text}`;
  if (end < lines.length) text = `${text}\n\n…`;
  return text;
}

/** @param {string} text */
function linkText(text) {
  return text.replace(/[[\]\\]/g, "\\$&");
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
  const stems = queryStems(query);
  if (found.length === 0) {
    let reason = "No pages matched.";
    if (stems.length === 0) reason = "The query has only common words such as how, do, and the, which search ignores.";
    return `${heading}${reason} Try other keywords, or read the list of every page at ${absoluteUrl("/docs/llms.txt")}.\n`;
  }

  const sections = found.map(({ url, score, info, opening, sections: matched }) => {
    let section = `## ${info.title} (score: ${score.toFixed(3)})\n\nURL: ${absoluteUrl(url)}\nMarkdown: ${markdownUrl(url)}\n`;
    if (info.description) section += `\n${info.description}\n`;
    if (opening) section += `\n${excerpt(opening, stems, MAX_OPENING_LENGTH)}\n`;
    for (const match of matched.slice(0, MAX_SECTIONS_PER_PAGE)) {
      if (match.heading) section += `\nSection: [${linkText(match.heading)}](${absoluteUrl(match.url)})\n`;
      if (match.markdown) section += `\n${excerpt(match.markdown, stems)}\n`;
    }
    return section;
  });
  return `${heading}${sections.join("\n---\n\n")}`;
}
