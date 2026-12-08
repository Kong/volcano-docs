// Kept to Node built-ins so next.config.ts can load it.
//
// Names the agent search index a build publishes. It is a hash of everything
// the index can depend on: the pages, all of the site's code and build
// configuration, the locked dependencies, and the site address its links use.
// Whole directories, not a list of the modules involved, so a new import
// cannot be left out; a change that does not alter the index only renames it.
// next.config.ts fixes it into the build, so a server loads only the index its
// own build published: not the previous deploy's during a rollout, and not
// production's from a preview or a local run, which build their own index
// instead.
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";

const INPUTS = ["content", "next.config.ts", "pnpm-lock.yaml", "scripts", "source.config.ts", "src"];

/** @param {string} dir */
function files(dir) {
  if (!fs.statSync(dir).isDirectory()) return [dir];
  return fs
    .readdirSync(dir, { withFileTypes: true })
    .sort((a, b) => a.name.localeCompare(b.name))
    .flatMap((entry) => files(path.join(dir, entry.name)));
}

/** @param {string} [root] */
export function agentSearchIndexId(root = process.cwd()) {
  const hash = createHash("sha256");
  hash.update(`DOCS_SITE_URL=${process.env.DOCS_SITE_URL ?? ""}\0`);
  for (const input of INPUTS) {
    for (const file of files(path.join(root, input))) {
      hash.update(path.relative(root, file));
      hash.update("\0");
      hash.update(fs.readFileSync(file));
      hash.update("\0");
    }
  }
  return hash.digest("hex").slice(0, 16);
}
