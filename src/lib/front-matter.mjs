// Kept free of imports so client components can use it without bundling more.

/**
 * Markdown without the YAML front matter block at its top, if it has one.
 * Page .md responses open with the `agent:` fields for agents that fetch them;
 * a person copying the page wants only the page.
 *
 * @param {string} markdown
 */
export function withoutFrontMatter(markdown) {
  return markdown.replace(/^---\n[\s\S]*?\n---\n+/, "");
}
