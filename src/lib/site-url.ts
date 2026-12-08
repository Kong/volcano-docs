import { markdownPath } from "./site-routes.mjs";

// Production builds default to the public origin so deploys need no project
// variable. DOCS_SITE_URL overrides it for any other host.
function defaultSiteUrl(): string {
  if (process.env.NODE_ENV === "production") return "https://docs.volcano.dev";
  return "http://localhost:3000";
}

export const siteUrl = new URL(process.env.DOCS_SITE_URL ?? defaultSiteUrl());

// Absolute so the links still work once an agent has the text out of context.
export function absoluteUrl(path: string): string {
  return new URL(path, siteUrl).toString();
}

export function markdownUrl(pageUrl: string): string {
  return absoluteUrl(markdownPath(pageUrl));
}
