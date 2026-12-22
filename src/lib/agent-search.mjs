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

import { components, create, insertMultiple, load, save, search } from "@orama/orama";

export const SEARCH_PATH = "/.well-known/search";

// Where the build publishes the index named `id`
// (scripts/emit-agent-search-index.mjs), gzip-compressed, for the search route
// to load on a cold start.
export const AGENT_SEARCH_INDEX_DIR = "/docs/agent-search-index";

/** @param {string} id */
export function agentSearchIndexPath(id) {
  return `${AGENT_SEARCH_INDEX_DIR}/${id}.json.gz`;
}

const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]", "0.0.0.0"]);

// A download of the published index that times out is tried again before the
// search falls back to indexing every page, which takes most of a minute.
export const INDEX_FETCH_ATTEMPTS = 2;

/** @param {unknown} error */
function isTimeoutError(error) {
  // AbortSignal.timeout rejects the request, or the body read, with a TimeoutError.
  return typeof error === "object" && error !== null && "name" in error && error.name === "TimeoutError";
}

/**
 * Runs `load`, trying it again only after a timeout, up to `attempts` times in
 * all. Every failed attempt goes to `onFailure`; the last error is thrown.
 *
 * @template T
 * @param {() => Promise<T>} load
 * @param {(error: unknown, attempt: number) => void} onFailure
 * @param {number} [attempts]
 * @returns {Promise<T>}
 */
export async function retryOnTimeout(load, onFailure, attempts = INDEX_FETCH_ATTEMPTS) {
  for (let attempt = 1; ; attempt++) {
    try {
      return await load();
    } catch (error) {
      onFailure(error, attempt);
      if (attempt >= attempts || !isTimeoutError(error)) throw error;
    }
  }
}

/**
 * Where a server can download its published index: the docs frontend's own
 * address (DOCS_FRONTEND_URL, which the deploy sets; staging's site redirects
 * /docs elsewhere), then the site's. Never an address a request names: the
 * index loaded there answers every later search on that server, and the build
 * id it must carry is public. A request to this machine is a local
 * `next start` or CI, which serve their own build's index.
 *
 * @param {{ requestUrl: string, frontendUrl?: string, siteUrl: string }} addresses
 */
export function agentSearchIndexOrigins({ requestUrl, frontendUrl, siteUrl }) {
  const origins = [frontendUrl, siteUrl];
  const requested = new URL(requestUrl);
  if (LOCAL_HOSTS.has(requested.hostname)) origins.unshift(requested.origin);
  return [...new Set(origins.filter((origin) => origin).map((origin) => new URL(origin).origin))];
}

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

const HEADING = /^#{1,6}\s+(.+?)\s*#*\s*$/;
const FENCE = /^\s{0,3}(`{3,}|~{3,})(.*)$/;

/**
 * For each line, whether it is in a code block (its fences included) and the
 * fence that opened that block. As in CommonMark, a block closes only on a
 * bare fence of the same character at least as long as the one that opened
 * it, so a ```js line inside a ~~~ block is code, not a fence.
 *
 * @param {string[]} lines
 * @returns {{ inCode: boolean, fence: boolean, opener?: string, marker?: string }[]}
 */
function codeBlocks(lines) {
  let open = null;
  return lines.map((line) => {
    const fence = FENCE.exec(line);
    if (open) {
      const state = { inCode: true, fence: false, opener: open.line, marker: open.marker };
      const closes = fence && fence[1][0] === open.marker[0] && fence[1].length >= open.marker.length && fence[2].trim() === "";
      if (closes) {
        open = null;
        state.fence = true;
      }
      return state;
    }
    if (!fence) return { inCode: false, fence: false };
    open = { line, marker: fence[1] };
    return { inCode: true, fence: true, opener: line, marker: fence[1] };
  });
}

/**
 * A heading's text as a reader sees it: link text without its target, no code
 * ticks or emphasis.
 *
 * @param {string} heading
 */
function headingText(heading) {
  return heading
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/`/g, "")
    .replace(/(\*\*|__)/g, "")
    .trim();
}

/**
 * Anchors for headings the page's own anchors do not cover, made the way
 * github-slugger (which Fumadocs uses) makes them: punctuation dropped, spaces
 * to hyphens, nothing trimmed, and a repeated heading numbered.
 */
function slugger() {
  const used = new Set();
  return function slug(text) {
    const base = text.toLowerCase().replace(/[^\p{L}\p{M}\p{N}\p{Pc} -]/gu, "").replace(/ /g, "-");
    let id = base;
    for (let count = 1; used.has(id); count += 1) id = `${base}-${count}`;
    used.add(id);
    return id;
  };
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
  const lines = markdown.split("\n");
  codeBlocks(lines).forEach(({ inCode, fence }, index) => {
    const line = lines[index];
    const heading = !inCode && HEADING.exec(line);
    if (heading) {
      sections.push({ id: "", heading: headingText(heading[1]), lines: [], prose: [], code: [] });
      return;
    }
    const section = sections.at(-1);
    section.lines.push(line);
    if (inCode && !fence) section.code.push(line);
    if (!inCode) section.prose.push(line);
  });
  const headings = sections.slice(1);
  // Both lists come from the same source, so they line up unless a heading
  // is one Fumadocs does not anchor.
  const aligned = headingIds.length === headings.length;
  const slug = slugger();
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

// Orama's English tokenizer keeps hyphens and apostrophes inside a word, so
// "row-level" would not match "row" and "project's" would not match
// "project". Text is indexed with each such word both whole and in parts, so
// "row level" finds it. A query keeps it whole: split, an identifier such as
// X-Volcano-Execution-Name would rank by its common parts instead of by the
// rare whole. Orama names the property when it indexes and not when it
// searches.
const JOINED = /[-'\u2019]/;

function stemmingTokenizer() {
  const tokenizer = components.tokenizer.createTokenizer({ stemming: true, stopWords: STOP_WORDS });
  const tokenize = tokenizer.tokenize;
  tokenizer.tokenize = (text, language, property, ...rest) => {
    const whole = tokenize(String(text), language, property, ...rest);
    if (property === undefined || !JOINED.test(String(text))) return whole;
    const parts = tokenize(String(text).replaceAll(new RegExp(JOINED, "g"), " "), language, property, ...rest);
    return [...new Set([...whole, ...parts])];
  };
  return tokenizer;
}

// Orama matches a query word as a prefix, so "code" also finds "codex" and
// "cli" finds "client": right for a search box that runs as you type, wrong for
// an agent that sends whole words. Ending every word with a character the
// tokenizer never keeps makes a match end where the word ends. Stemming still
// matches other forms of a word.
const WORD_END = "$";

function wholeWordTokenizer() {
  const tokenizer = stemmingTokenizer();
  const tokenize = tokenizer.tokenize;
  tokenizer.tokenize = (...args) => tokenize(...args).map((token) => token + WORD_END);
  return tokenizer;
}

// Stems words the way the index does, whole and in parts, for finding the
// lines of a section that match. Uncached: queries bring endless distinct words.
const excerptTokenizer = stemmingTokenizer();

/** @param {string} text */
function stems(text) {
  return excerptTokenizer.tokenize(text, undefined, "excerpt", false);
}

function emptyIndex() {
  return create({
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
    // Results are ranked by relevance, never sorted by a property, and the
    // sort index was a quarter of the published file.
    sort: { enabled: false },
  });
}

/**
 * @param {import("@orama/orama").AnyOrama} db
 * @param {Map<string, string>} openings
 * @param {SearchPage[]} pages
 */
function searchIndex(db, openings, pages) {
  return {
    db,
    openings,
    pages: new Map(pages.map((page) => [page.url, page])),
    cacheLimit: db.tokenizer.normalizationCache.size + MAX_CACHED_QUERY_TOKENS,
  };
}

/**
 * @param {SearchSource[]} sources
 */
export async function createSearchIndex(sources) {
  const db = emptyIndex();
  const sections = sources.flatMap(pageSections);
  await insertMultiple(db, sections);
  const openings = new Map(sections.filter((section) => section.url === section.page).map((section) => [section.page, section.markdown]));
  return searchIndex(db, openings, sources.map((source) => source.page));
}

// A section's fields that only indexing reads. The search reads a hit's page,
// url, heading, and markdown, so the saved index leaves the rest out.
const STORED_FIELDS = ["page", "url", "heading", "markdown"];

/**
 * The index as JSON, named `id`, for the build to publish and a cold start to
 * load instead of indexing every page again.
 *
 * @param {Awaited<ReturnType<typeof createSearchIndex>>} index
 * @param {string} id
 */
export function saveSearchIndex({ db, openings, pages }, id) {
  const orama = save(db);
  // save() hands back the live documents, so copy the fields kept rather
  // than delete the others.
  const docs = Object.fromEntries(
    Object.entries(orama.docs.docs).map(([id, doc]) => [id, Object.fromEntries(STORED_FIELDS.map((field) => [field, doc[field]]))]),
  );
  return {
    id,
    orama: { ...orama, docs: { ...orama.docs, docs } },
    openings: [...openings],
    pages: [...pages.values()],
  };
}

/**
 * @param {ReturnType<typeof saveSearchIndex>} saved
 * @param {string} id the index this build expects
 */
export function loadSearchIndex(saved, id) {
  if (saved?.id !== id) {
    throw new Error(`agent search: the index is ${saved?.id}, not this build's ${id}`);
  }
  const db = emptyIndex();
  load(db, saved.orama);
  return searchIndex(db, new Map(saved.openings), saved.pages);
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
 * The query's words as the index stems them, for finding where in a section
 * they appear: "approve" and "approvals" share a stem.
 *
 * @param {string} query
 */
export function queryStems(query) {
  return [...new Set(stems(query))];
}

/**
 * @param {string} line
 * @param {string[]} wanted
 */
function matchCount(line, wanted) {
  const found = new Set(stems(line));
  return wanted.filter((stem) => found.has(stem)).length;
}

/** @param {string} line */
function isTableRow(line) {
  return /^\s*\|/.test(line);
}

/** @param {string} line */
function isTableSeparator(line) {
  return /^\s*\|[\s:|-]*-[\s:|-]*$/.test(line);
}

/**
 * The header and separator rows of the table that `index` is a row of, or
 * none when the row is one of them.
 *
 * @param {string[]} lines
 * @param {number} index
 */
function tableHeader(lines, index) {
  if (!isTableRow(lines[index])) return [];
  let header = index;
  while (header > 0 && isTableRow(lines[header - 1])) header -= 1;
  if (index <= header + 1 || !isTableSeparator(lines[header + 1])) return [];
  return [lines[header], lines[header + 1]];
}

/**
 * A long line cut to the budget around the first word of the query in it.
 *
 * @param {string} line
 * @param {string[]} wanted
 * @param {number} budget
 */
function lineWindow(line, wanted, budget) {
  let at = 0;
  for (const word of line.matchAll(/[\p{L}\p{N}_]+/gu)) {
    if (stems(word[0]).some((stem) => wanted.includes(stem))) {
      at = word.index;
      break;
    }
  }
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
 * Prose beats code, which counts half. A table row keeps its table's header
 * and a code line its block's fences, so the excerpt is still valid markdown.
 *
 * @param {string} markdown
 * @param {string[]} wanted the query's stems, from queryStems
 * @param {number} [budget]
 */
export function excerpt(markdown, wanted, budget = MAX_SECTION_LENGTH) {
  if (markdown.length <= budget) return markdown;
  const lines = markdown.split("\n");
  const blocks = codeBlocks(lines);
  const weights = lines.map((line, index) => matchCount(line, wanted) / (blocks[index].inCode ? 2 : 1));
  let best = 0;
  weights.forEach((weight, index) => {
    if (weight > weights[best]) best = index;
  });

  const header = tableHeader(lines, best);
  const reserved = header.reduce((sum, line) => sum + line.length + 1, 0);
  const room = Math.max(budget - reserved, Math.floor(budget / 2));

  if (lines[best].length > room) {
    const cut = lineWindow(lines[best], wanted, room);
    const block = blocks[best];
    if (block.inCode && !block.fence) return `${block.opener.trim()}\n${cut}\n${block.marker}`;
    if (header.length > 0) return [...header, cut].join("\n");
    return cut;
  }

  let start = best;
  let end = best + 1;
  let length = lines[best].length;
  let grew = true;
  while (grew) {
    grew = false;
    if (end < lines.length && length + lines[end].length + 1 <= room) {
      length += lines[end].length + 1;
      end += 1;
      grew = true;
    }
    if (start > 0 && length + lines[start - 1].length + 1 <= room) {
      start -= 1;
      length += lines[start].length + 1;
      grew = true;
    }
  }

  // Leave out a fence that would open an empty block at the end of the window
  // or close one at its start, and a table header whose rows all fall outside.
  if (end - start > 1 && blocks[start].fence && blocks[start].inCode && start > 0 && blocks[start - 1].inCode && !blocks[start - 1].fence) {
    start += 1;
  }
  if (end - start > 1 && blocks[end - 1].fence && end < lines.length && blocks[end].inCode) end -= 1;
  while (end - start > 1 && end > best + 1 && isTableRow(lines[end - 1]) && end < lines.length && isTableSeparator(lines[end])) end -= 1;
  while (end - start > 2 && end > best + 2 && isTableSeparator(lines[end - 1]) && !isTableRow(lines[end] ?? "")) end -= 2;

  const window = lines.slice(start, end);
  // A window that starts inside a table needs the table's header rows.
  const missingHeader = tableHeader(lines, start).filter((row) => !window.includes(row));
  if (isTableSeparator(lines[start])) missingHeader.splice(0, missingHeader.length, ...tableHeader(lines, start + 1).slice(0, 1));
  window.unshift(...missingHeader);
  // Reopen a code block the window starts inside of, and close one it ends in.
  const first = blocks[start];
  if (first.inCode && !(first.fence && first.opener === lines[start])) window.unshift(first.opener.trim());
  const last = blocks[end - 1];
  const closesItself = last.fence && last.opener !== lines[end - 1];
  if (last.inCode && !closesItself) window.push(last.marker);

  let text = window.join("\n").trim();
  if (start > 0) text = `…\n\n${text}`;
  if (end < lines.length) text = `${text}\n\n…`;
  return text;
}

/** @param {string} text */
function comparable(text) {
  return text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
}

/**
 * A page's opening without a first paragraph that only repeats its
 * description, which the result already shows.
 *
 * @param {string} opening
 * @param {string | undefined} description
 */
function withoutDescription(opening, description) {
  if (!description) return opening;
  const [first, ...rest] = opening.split(/\n\s*\n/);
  if (comparable(first) !== comparable(description)) return opening;
  return rest.join("\n\n").trim();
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
    const intro = withoutDescription(opening, info.description);
    if (intro) section += `\n${excerpt(intro, stems, MAX_OPENING_LENGTH)}\n`;
    for (const match of matched.slice(0, MAX_SECTIONS_PER_PAGE)) {
      if (match.heading) section += `\nSection: [${linkText(match.heading)}](${absoluteUrl(match.url)})\n`;
      if (match.markdown) section += `\n${excerpt(match.markdown, stems)}\n`;
    }
    return section;
  });
  return `${heading}${sections.join("\n---\n\n")}`;
}
