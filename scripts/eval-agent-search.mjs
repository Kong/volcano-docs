#!/usr/bin/env node
// Measures how well /.well-known/search serves an agent, against a running
// site: for each query in scripts/agent-search-queries.json, whether an
// expected page is first (hit@1) or in the top three (hit@3), its reciprocal
// rank, whether the response already holds the answer so the agent needs no
// second fetch, and how many tokens the response costs.
//
//   node scripts/eval-agent-search.mjs [--url http://localhost:3000] [--queries file.json] [--check] [--verbose]
//
// --check exits non-zero when a score falls below its floor in THRESHOLDS, so
// CI catches a ranking change that makes search worse.
import fs from "node:fs";
import path from "node:path";
import { parseArgs } from "node:util";

const QUERIES_PATH = path.join(import.meta.dirname, "agent-search-queries.json");

// About five points under the scores when the set was written (hit@1 0.63,
// hit@3 0.76, MRR 0.71, answered 0.56), so an edit to the docs does not fail
// CI but a ranking change that makes search worse does. Raise them when
// ranking improves.
//
// The queries were written from the docs alone, by someone who had not seen
// the ranking code, and half were held back until tuning was done. Tuning
// against them makes the scores flatter the search: to judge a ranking change,
// also write a few new queries it has not seen. A query whose page moved or
// whose answer was reworded fails as a miss; update it with the docs.
export const THRESHOLDS = { hit1: 0.58, hit3: 0.7, mrr: 0.65, answered: 0.5 };

/**
 * Text as a reader sees it: no link targets, markdown emphasis, code ticks,
 * or table pipes, and single spaces.
 *
 * @param {string} text
 */
export function plainText(text) {
  return text
    .replace(/\]\([^)]*\)/g, "]")
    .replace(/[`*[\]]/g, "")
    .replace(/\|/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * The ranked page paths and the full text of a search response.
 *
 * @param {string} markdown
 */
export function parseResults(markdown) {
  const urls = [...markdown.matchAll(/^URL: (\S+)$/gm)].map((match) => new URL(match[1]).pathname);
  return { urls, text: plainText(markdown) };
}

/**
 * @param {{ q: string, kind: string, expected: string[], answer: string | null }} query
 * @param {{ urls: string[], text: string }} result
 */
export function scoreQuery(query, result) {
  const rank = result.urls.findIndex((url) => query.expected.includes(url)) + 1;
  let answered = null;
  if (query.answer !== null) answered = result.text.includes(plainText(query.answer));
  let reciprocalRank = 0;
  if (rank > 0) reciprocalRank = 1 / rank;
  return { rank, hit1: rank === 1, hit3: rank > 0 && rank <= 3, reciprocalRank, answered };
}

/** @param {ReturnType<typeof scoreQuery>[]} scores */
export function summarize(scores) {
  const withAnswer = scores.filter((score) => score.answered !== null);
  function share(list, test) {
    if (list.length === 0) return 0;
    return list.filter(test).length / list.length;
  }
  return {
    queries: scores.length,
    hit1: share(scores, (score) => score.hit1),
    hit3: share(scores, (score) => score.hit3),
    mrr: scores.reduce((sum, score) => sum + score.reciprocalRank, 0) / Math.max(scores.length, 1),
    answered: share(withAnswer, (score) => score.answered),
  };
}

function percent(value) {
  return `${(value * 100).toFixed(0)}%`;
}

async function main() {
  const { values } = parseArgs({
    options: {
      url: { type: "string", default: "http://localhost:3000" },
      queries: { type: "string", default: QUERIES_PATH },
      check: { type: "boolean", default: false },
      verbose: { type: "boolean", default: false },
    },
  });
  const queries = JSON.parse(fs.readFileSync(values.queries, "utf8"));
  const rows = [];
  for (const query of queries) {
    const url = new URL("/.well-known/search", values.url);
    url.searchParams.set("q", query.q);
    const started = performance.now();
    const response = await fetch(url);
    const markdown = await response.text();
    const milliseconds = performance.now() - started;
    if (!response.ok) throw new Error(`${url}: HTTP ${response.status}\n${markdown}`);
    const result = parseResults(markdown);
    rows.push({ query, score: scoreQuery(query, result), result, tokens: Math.round(markdown.length / 4), milliseconds });
  }

  const kinds = [...new Set(queries.map((query) => query.kind))];
  console.log("kind        queries  hit@1  hit@3   MRR  answered");
  for (const kind of [...kinds, "all"]) {
    const scores = rows.filter((row) => kind === "all" || row.query.kind === kind).map((row) => row.score);
    const summary = summarize(scores);
    console.log(
      `${kind.padEnd(12)}${String(summary.queries).padStart(7)}  ${percent(summary.hit1).padStart(5)}  ${percent(summary.hit3).padStart(5)}  ${summary.mrr.toFixed(2).padStart(4)}  ${percent(summary.answered).padStart(8)}`,
    );
  }
  const tokens = rows.map((row) => row.tokens).sort((a, b) => a - b);
  const times = rows.map((row) => row.milliseconds).sort((a, b) => a - b);
  console.log(`response tokens: median ${tokens[Math.floor(tokens.length / 2)]}, max ${tokens.at(-1)}`);
  console.log(`latency: median ${times[Math.floor(times.length / 2)].toFixed(0)}ms, max ${times.at(-1).toFixed(0)}ms`);

  const misses = rows.filter((row) => !row.score.hit1 || row.score.answered === false);
  if (values.verbose && misses.length > 0) {
    console.log("\nmisses:");
    for (const { query, score, result } of misses) {
      let rank = "not found";
      if (score.rank > 0) rank = `rank ${score.rank}`;
      let answer = "";
      if (score.answered === false) answer = ", answer missing";
      console.log(`- ${query.q} (${rank}${answer})\n    expected ${query.expected.join(", ")}\n    got      ${result.urls.slice(0, 3).join(", ")}`);
    }
  }

  if (!values.check) return;
  const summary = summarize(rows.map((row) => row.score));
  const failed = Object.entries(THRESHOLDS).filter(([key, floor]) => summary[key] < floor);
  for (const [key, floor] of failed) console.error(`eval-agent-search: ${key} ${summary[key].toFixed(2)} is under ${floor}`);
  if (failed.length > 0) process.exit(1);
}

if (import.meta.main) await main();
