// Prints the docs frontend's own address for DOCS_FRONTEND_URL, where the
// agent search downloads its published index (see
// src/app/.well-known/search/route.ts). Prints nothing before the frontend's
// first deploy creates it. Run after `volcano login`.
import { isMissingFrontend, parseFrontend, volcano } from "./deploy-frontend.mjs";

try {
  process.stdout.write(parseFrontend(volcano("get", "docs")).url ?? "");
} catch (error) {
  if (!isMissingFrontend(error, "docs")) throw error;
}
