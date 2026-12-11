---
title: 'Deploy from GitHub'
description: 'Connect a GitHub repository to a Volcano project so every push to the production branch deploys your functions and frontend automatically.'
---

Connect a GitHub repository to a project and Volcano deploys it on every push to
the production branch — no CLI step in your pipeline.

```http
PUT /projects/{id}/git-deploy-settings
Authorization: Bearer <platform_token>
Content-Type: application/json

{
  "auto_deploy_enabled": true,
  "deploy_functions": true,
  "frontend_name": "web"
}
```

With that saved and a repository connected, `git push origin main` builds and
deploys the functions under `volcano/functions/` and the frontend at the
configured app root.

## Repository layout

For repositories you connect directly, Volcano discovers functions from the
file tree and deploys the frontend selected in Git deploy settings.

```text
my-repo/
├── volcano/
│   ├── functions/
│   │   ├── hello.js              # single-file function -> "hello"
│   │   ├── checkout/             # directory function   -> "checkout"
│   │   │   ├── index.mjs         # imports ./_shared/db.js, not ../_shared/db.js
│   │   │   └── tax.mjs
│   │   └── _shared/              # shared code, deployed beside each entry file
│   │       └── db.js
│   └── migrations/               # applied first when apply_migrations is on
│       └── 001_create_orders.sql
├── web/                          # frontend app root (package.json here)
│   ├── package.json
│   └── app/
└── package.json                  # dependency manifest for functions
```

**Functions** are the entries directly under `volcano/functions/` in your build
root:

| Entry       | Function name | Entry file                                                                                                                                                                                                  |
| ----------- | ------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `hello.js`  | `hello`       | the file itself                                                                                                                                                                                             |
| `checkout/` | `checkout`    | a non-TypeScript `index.*`, else the runtime's handler file (`index.js`, `main.py`, `main.rb`), else the first non-TypeScript source file by name, else `index.ts`, `index.mts`, `index.cts` or `index.tsx` |

Node.js functions deploy `.js` and `.mjs` files, and TypeScript in `.ts`, `.mts`,
`.cts`, and `.tsx` files, which Volcano compiles during the build. See
[TypeScript](../functions/creating-functions.md#typescript). JavaScript wins
over TypeScript: `hello.js` beside `hello.ts`, or `checkout/index.js` beside
`checkout/index.ts`, deploys the JavaScript. Across entries of one name, a
function whose entry isn't TypeScript wins too: `hello.mjs` or `hello.py`
beside a `hello/` directory holding only `index.ts` deploys the file. Of two
TypeScript entries, a `hello/` directory wins over `hello.ts`. `.tsx` ranks
after the other TypeScript: `hello.ts` deploys beside `hello.tsx` or a `hello/`
directory holding only `index.tsx`. Two other TypeScript files of one name, such
as `hello.ts` and `hello.mts`, fail the push. Keep
shared TypeScript that isn't a function under a `_`-prefixed name, such as
`_lib/`, so it isn't taken for one.

Inside a function directory, TypeScript is the entry only as `index.ts`,
`index.mts`, `index.cts`, or `index.tsx`, and only when no other file can be.
TypeScript never changes what a directory already deploys: `main.py` or `main.rb` beside
`index.ts` stays a Python or Ruby function, and a JavaScript file beside it
stays the entry, and `index.ts`, `index.mts`, or `index.cts` stays it beside
`index.tsx`. A directory whose entry is TypeScript must hold only one of
`index.ts`, `index.mts`, and `index.cts`; more than one fails the push with
`source_invalid`.

A function whose TypeScript has no entry Volcano compiles isn't deployed: a
`checkout/` directory with only `src/index.ts` and tool configs such as
`vitest.config.ts` at its top, or a `checkout/handler.ts`.
Neither is `checkout/index.ts` beside a shipped `index.cjs`, an extensionless
`index` file, or an `index/` directory holding a `package.json`, `index.js`,
`index.json`, or `index.node`: Git deploy reads only `.js` and `.mjs` as a
JavaScript entry, and the build wouldn't compile `index.ts` beside a module
Node.js already loads. An empty `index/` directory, or one with none of these,
doesn't stop the compile. The push deploys everything else and fails with
`typescript_not_compiled`. Move the handler to `checkout/index.ts`, remove the
shipped module beside it, or commit `index.js`.

Names must be DNS-safe: lowercase letters, digits, and internal hyphens, 1–63
characters. `batch`, `invocations`, and `logs` are reserved. Other entries that
do not qualify — an unsupported file type, a hidden entry, a name Volcano cannot
deploy — are **skipped silently** so one stray file cannot fail the whole push.
Two entries resolving to the same name (`foo.js` and `foo/`) fail the run,
unless one is TypeScript and gives way as described above.

**Shared code** is any `_`-prefixed file or directory under `volcano/` or
`volcano/functions/`. Each one is copied into every function under its own
name, next to the function's entry file. So every function imports
`volcano/functions/_shared/db.js` as `./_shared/db.js`, including a directory
function such as `checkout/`. `../_shared/db.js` works in your repository but
fails once deployed with `Cannot find module`. The same goes for a single-file
function and shared code under `volcano/`: `hello.js` imports
`volcano/_shared/db.js` as `./_shared/db.js`, not `../_shared/db.js`. When a
function imports shared code through a parent directory like this, its
[build log](../functions/logs.md#deployment-logs) warns, naming the file, the
line, and the import to use instead. See
[Shared code](../functions/creating-functions.md#shared-code) to make your tests
resolve the same imports.

**Dependency manifests** (`package.json`, `requirements.txt`, `Gemfile`, and
their lockfiles) are taken from the function's own directory when it has any,
otherwise from the build root. The two sets are never mixed — a function with
its own `package.json` is not paired with the build root's lockfile.

**The frontend** is detected by a `package.json` at the app root, or by the
nearest `package.json` above it when its `build` script runs `next build <dir>`
on the app root, as `volcano init nextjs` sets up for `web/`. Its archive
excludes `node_modules`, `vendor`, `.git`, and `.volcano`. Function archives
exclude those plus the Python artifact directories `.venv`, `venv`,
`site-packages`, `__pycache__`, and `python_deps` — a frontend build root
carrying those still packages them, which counts against the size limits below.

**Frontend dependencies** install from the outermost directory in the frontend's
archive that has a lockfile or declares workspaces. With the layout above, a
lockfile beside the root `package.json` makes the root the install root. Its
install covers `web/` only when the root is a workspace that includes it, through
`pnpm-workspace.yaml` or a `workspaces` field. Otherwise the build fails because
`web/`'s dependencies aren't installed.

Already running on Volcano and want your code in Git? [Export your
source](export-to-git.md) can initialize a new empty repository and push the
project directly to its production branch.

### Exported projects with multiple frontends

[Source export](export-to-git.md) places each frontend in `frontends/<name>/`
and writes `.volcano/source-layout.json` with its name and app root. When that
file is present, every listed frontend deploys on each production-branch push.
The single frontend selection applies to repositories without that file.
Functions continue to deploy from `volcano/functions/` when Deploy functions is
on. Each listed frontend is compared on its own: a push leaves one that is
[unchanged](#unchanged-functions-and-frontends) on its current deployment.

A listed frontend that Volcano can tell the
[frontend build](../frontends/deploy.md) would refuse, by the checks
[import preflight](import-from-github.md#what-preflight-finds) reports, is
handled by whether it is live:

- **Not live yet**, such as a frontend newly added to the file or one whose
  first deployment failed: the push leaves it out and deploys the rest. When
  nothing else deploys, the run is `skipped` with `nothing_to_deploy`, and the
  message names the frontend and why.
- **Live**: the push refuses the commit. The run fails with `source_invalid`
  before migrations or any deploy, and `message` names the frontend and why. The
  live deployment keeps serving. Fix the frontend, or remove its mapping to stop
  deploying it, and push again.

### Choose frontend workspaces

To move an exported frontend, move its files and update
`.volcano/source-layout.json` in the same commit:

```json
{
  "version": 1,
  "frontends": [
    { "name": "web", "workspace": "apps/web", "app_root": "" },
    { "name": "admin", "workspace": "apps/admin", "app_root": "" }
  ]
}
```

`workspace` is relative to the configured project root. `app_root` is relative
to that workspace. Volcano packages the entire workspace, including shared
packages and dependency manifests, subject to the normal source exclusions.
Both paths must be clean relative paths contained within their parent, or the
run fails. A missing workspace, or an app root with no app there, makes the
frontend one Volcano can't build: the run leaves it out while it isn't live and
fails with `source_invalid` once it is, as described in [Exported projects with
multiple frontends](#exported-projects-with-multiple-frontends).

Omitting `workspace` keeps `frontends/<name>`. An explicit `"workspace": ""`
selects the project root. For a shared monorepo, give both frontends an empty
workspace and set their app roots to `apps/web` and `apps/admin`; both builds
then receive the shared dependencies. Each retry uses the layout from the same
commit.

Initial export always uses `frontends/<name>`; custom paths are configured in
Git after export. This layout belongs to the source commit, not
`volcano-config.yaml`.

## If you do not have a repository yet

Volcano never creates a repository for you. Commit your project locally, create
a repository on your own account or organization, push to it, then connect it.

Start with a local commit — both routes below push existing commits, so neither
works without one:

```bash
git init && git add -A && git commit -m "Initial commit"
git branch -M main
```

Then create the remote and push. With the [GitHub CLI](https://cli.github.com):

```bash
gh repo create my-app --private --source=. --push
```

Or create it in the GitHub UI and add the remote by hand. Create it **empty** —
no README, `.gitignore`, or license — so the first commit is the one you just
made:

```bash
git remote add origin https://github.com/<owner>/my-app.git
git push -u origin main
```

Either way you keep your own Git credentials — Volcano never mints, stores, or
asks for a push credential. With the repository pushed, continue below.

## 1. Connect GitHub

Start the connection flow and send the user to the returned URL:

- **No GitHub connection yet, or one that needs reconnecting:** the URL is
  GitHub's page for authorizing the Volcano GitHub App. A connection needs
  reconnecting when its token has expired and GitHub refuses to refresh it.
  Once you authorize, an account that can reach no installation of the App
  goes on to its install page; see
  [Installing from GitHub](#installing-from-github).
- **A working connection:** the URL is the App's install page, where you
  install it on another account or change which repositories it can access.

```bash
curl -X POST "https://api.volcano.dev/user/git/connect?provider=github" \
  -H "Authorization: Bearer $VOLCANO_TOKEN"
```

```json
{ "authorization_url": "https://github.com/login/oauth/authorize?client_id=...&state=..." }
```

The curl command illustrates the direct API flow. To complete it interactively,
the same browser client must make the start request and open the returned URL so
its binding cookie is available at the API callback. The Volcano dashboard
starts through its same-origin edge function instead:

```js
const redirect = `${location.origin}/settings/git`;
const response = await fetch(`/api/web/user/git/connect?provider=github&redirect=${encodeURIComponent(redirect)}`, {
  method: 'POST',
  credentials: 'include',
});
const { authorization_url } = await response.json();
location.assign(authorization_url);
```

The edge function forwards the request with `callback_url` set to its
same-origin provider callback, rewrites the binding cookie path for that route,
and returns the cookie to the browser.
The callback URL and `redirect` must be on the Volcano dashboard's origin, or
`http` to `127.0.0.1` or `[::1]` with a port; any other target answers `400`.
The callback must share an origin with `redirect` and cannot contain a query
string or fragment. Do not send `callback_url` directly from browser code to
`api.volcano.dev`; that would store the binding cookie on the API origin instead
of the application origin.

After the callback completes, the connection is stored against your user and is
reusable across projects:

```bash
curl "https://api.volcano.dev/user/git/connections" \
  -H "Authorization: Bearer $VOLCANO_TOKEN"
```

```json
{
  "connections": [
    {
      "id": "9f1c2b7e-1f34-4a0d-9c7a-5b2f1d0e8a11",
      "provider": "github",
      "provider_login": "acme-dev",
      "status": "active",
      "last_authenticated_at": "2026-08-11T16:58:02Z"
    }
  ]
}
```

### Installing from GitHub

You can also install the Volcano GitHub App from GitHub itself: from the App's
page, by changing which repositories it can access in your GitHub settings, or
by asking an organization owner to install it. GitHub then sends your browser
to Volcano without a connect flow behind it. Volcano connects nothing: it
creates no connection, binds no repository, and sets no cookie. It sends you
to the Git settings page in the dashboard:

```http
GET /github/callback?installation_id=52001234&setup_action=install
```

```http
HTTP/1.1 302 Found
Location: https://volcano.dev/dashboard/project-settings/git?github_install=1
Cache-Control: no-store
Referrer-Policy: no-referrer
```

From there, pick the project and connect the repository. The dashboard starts
the connect flow above, which finds the installation you just made. If you
asked an organization owner to install the App, connect after they approve it.

Authorizing from an account with no installation ends here too, whether you
are connecting for the first time or reconnecting: Volcano stores the
connection, sends you to the App's install page, and GitHub returns you to this
page, where the new installation is listed.

## 2. Pick an installation and repository

`volcano git repos` lists every installation and repository your connection
reaches. Through the API, both calls proxy GitHub live and persist nothing:

```bash
curl "https://api.volcano.dev/user/git/connections/$CONNECTION_ID/installations" \
  -H "Authorization: Bearer $VOLCANO_TOKEN"

curl "https://api.volcano.dev/user/git/connections/$CONNECTION_ID/installations/$INSTALLATION_ID/repositories" \
  -H "Authorization: Bearer $VOLCANO_TOKEN"
```

```json
{
  "repositories": [
    { "id": 812345678, "full_name": "acme/storefront", "default_branch": "main", "private": true, "is_empty": false }
  ]
}
```

## 3. Bind the repository to a project

From a checkout, `volcano git connect` binds the repository its remote names;
pass a URL to name one explicitly. Through the API:

```bash
curl -X PUT "https://api.volcano.dev/projects/$PROJECT_ID/git-connection" \
  -H "Authorization: Bearer $VOLCANO_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{
    "connection_id": "'"$CONNECTION_ID"'",
    "installation_id": '"$INSTALLATION_ID"',
    "repository_id": 812345678,
    "root_directory": "apps/api"
  }'
```

```json
{
  "repo_installation_id": 52001234,
  "repo_id": 812345678,
  "repo_full_name": "acme/storefront",
  "root_directory": "apps/api",
  "production_branch": "main",
  "production_branch_follows_default": true,
  "updated_at": "2026-08-11T17:04:22Z"
}
```

- `repository_id` is GitHub's stable numeric repository id. It survives renames,
  which is why it — not `repo_full_name` — is the binding.
- `root_directory` is the **build root** for a monorepo. Function discovery,
  dependency manifests, and the frontend app root are all resolved beneath it.
  Omit it for the repository root.
- `production_branch` is the branch a push must land on to deploy. Omit it and
  the project follows the repository's GitHub default branch, which Volcano keeps
  in step when you rename it on GitHub — so omitting it is also how a project
  goes back to following the default. Any other branch deploys from that branch
  instead. See [Deploy from a different
  branch](#deploy-from-a-different-branch).

  Sending back the branch the project **already deploys from**, when that is the
  repository's default — which is what you get by reading the connection,
  changing one field and sending it back — changes nothing either way, so a
  branch you pinned earlier stays pinned. Editing the root directory this way is
  safe. Sending the default branch when the project deploys from something else
  returns it to following the default.

  Changing `repository_id` and naming a branch other than the new repository's
  default in the same request returns `400`: the branch is almost always the old
  repository's, sent back unchanged. Reconnect first, then set the branch. A
  repository that reports no default branch, as one with no commits can,
  accepts any branch, including on a rebind.

- `production_branch_follows_default` is `true` while the branch tracks the
  repository's default and `false` once you pin one. Before you re-run the
  connect call for the same repository, read the connection; if this is
  `false`, send `production_branch` back, or omitting it discards the pin.

Several projects may bind the same repository. Binding never creates or deletes
anything on GitHub; `DELETE` on the same path only unbinds the project.

If [LavaFlow](../guides/lavaflow.md) is on for a project that had no repository
when it was turned on, the first repository you bind is the one LavaFlow fixes
issues in, unless LavaFlow's `fix_blocker` asks you to turn it on again after
the link. Binding another later, or unbinding it, pauses LavaFlow until the
owner turns it on again with `volcano cloud lavaflow enable`. Binding that
repository again resumes LavaFlow with no new turn-on.

**A person chooses the repository.** Binding or changing it needs a platform
token or the dashboard. A [project access
token](../api-reference/using-the-api.md) gets `403`:

```json
{
  "error": "project access tokens cannot change a project's repository; a person changes it in the dashboard or with a platform token"
}
```

CI and agents holding a project access token can still [change the root
directory](#change-the-root-directory) and [the production
branch](#deploy-from-a-different-branch), which stay within the repository a
person chose.

### Change the root directory

Move a project to another directory of the same repository without touching the
binding:

```bash
curl -X PUT "https://api.volcano.dev/projects/$PROJECT_ID/git-connection/root-directory" \
  -H "Authorization: Bearer $VOLCANO_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{ "root_directory": "apps/storefront" }'
```

```json
{
  "repo_installation_id": 52001234,
  "repo_id": 812345678,
  "repo_full_name": "acme/storefront",
  "root_directory": "apps/storefront",
  "production_branch": "main",
  "production_branch_follows_default": true,
  "updated_at": "2026-08-11T17:12:40Z"
}
```

- The path is relative to the repository root. `""`, `.` and `/` mean the root
  itself.
- It names the folder that contains `volcano/`, not `volcano/` itself: functions
  deploy from `volcano/functions/` under it. A push whose root directory holds
  `functions/` but no `volcano/` deploys no function. With no frontend
  configured, its run is `skipped` with `nothing_to_deploy`, `error.message`
  names the root directory to set, and [project health](health.md) reports it.
  A configured frontend that the root directory doesn't contain fails the run
  with `source_invalid` instead.
- The response shows the path the way a deploy reads it, so `./apps/storefront/`
  comes back as `apps/storefront`.
- An absolute path, or one that climbs out of the repository with `..`, returns
  `400`.
- A project with no repository connected returns `404`.
- Once the project's source is [exported to Git](export-to-git.md), the root
  directory is fixed and this returns `409`.

### Deploy from a different branch

A project can deploy from any branch. Change it without touching the binding:

```bash
curl -X PUT "https://api.volcano.dev/projects/$PROJECT_ID/git-connection/production-branch" \
  -H "Authorization: Bearer $VOLCANO_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{ "production_branch": "release" }'
```

```json
{
  "repo_installation_id": 52001234,
  "repo_id": 812345678,
  "repo_full_name": "acme/storefront",
  "root_directory": "apps/api",
  "production_branch": "release",
  "production_branch_follows_default": false,
  "updated_at": "2026-08-11T17:09:03Z"
}
```

**The branch does not have to exist yet.** It is validated as a Git branch name
and nothing more, so you can point a project at a branch you are about to push —
which is what makes this work for a repository you created empty and are
about to push into.

Once you set the branch here, it is yours: renaming the repository's default
branch on GitHub no longer moves it, and `production_branch_follows_default`
reads `false`. This holds even when the branch you set is
the current default — use this endpoint, not the connect call, when you want to
pin a project to the default branch it already deploys from.

Projects that never set a branch keep following the default. To return one to
following it, send an empty branch:

```bash
curl -X PUT "https://api.volcano.dev/projects/$PROJECT_ID/git-connection/production-branch" \
  -H "Authorization: Bearer $VOLCANO_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{ "production_branch": "" }'
```

The response carries the repository's current default branch with
`production_branch_follows_default: true`, and later default-branch renames on
GitHub move the project again. Volcano reads the default through the project
owner's GitHub connection:

| Status | When                                                                                   |
| ------ | -------------------------------------------------------------------------------------- |
| `400`  | The repository has no commits yet. Push one first; until then a pin stays as it was.   |
| `400`  | Code `feature_unavailable`: GitHub is not configured for this Volcano deployment.      |
| `409`  | The owner's GitHub connection needs reconnecting or has lost access to the repository. |
| `429`  | GitHub rate limited the read. Try again shortly.                                       |

Volcano reads the default once more after switching the project over, to catch
a rename that landed in between. If that read fails, the switch has already
happened. Send the same request again to confirm the branch.

Pushes to any other branch are ignored — there is one deployment branch per
project, and nothing else deploys.

## 4. Turn on auto-deploy

**Connecting a repository already turned this on.** Step 3 set
`auto_deploy_enabled` and `deploy_functions` to `true`, so pushes deploy your
functions without any call here.

Use this endpoint to deploy a frontend as well, to change the build roots, or
to turn auto-deploy off. It is a full replace, so send every field you want to
keep — including the two that are already on:

```bash
curl -X PUT "https://api.volcano.dev/projects/$PROJECT_ID/git-deploy-settings" \
  -H "Authorization: Bearer $VOLCANO_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{
    "auto_deploy_enabled": true,
    "deploy_functions": true,
    "frontend_name": "web",
    "frontend_app_root": "web"
  }'
```

| Field                 | Effect                                                                                                                                                                                                                                                                                                          |
| --------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `auto_deploy_enabled` | Master switch, on from the first connect. A push that arrives while this is off is never deployed, and turning it on later does not deploy that push retroactively. Once you save settings here they are never defaulted over again — rebinding, disconnecting and reconnecting all leave them as you set them. |
| `deploy_functions`    | Deploy every function discovered under `volcano/functions/`.                                                                                                                                                                                                                                                    |
| `frontend_name`       | Legacy frontend to deploy. In Git mode, explicitly send an empty string to stop deploying it; omission cannot clear an existing selection. In platform mode, omit or empty to deploy no frontend. The frontend does not have to exist yet — it is created on the first deploy.                                  |
| `frontend_app_root`   | App root the frontend builds from, relative to `root_directory`. Requires `frontend_name`; omit for the build root itself.                                                                                                                                                                                      |
| `apply_migrations`    | Apply the commit's pending migrations before anything deploys. Off until you turn it on. Omitting it keeps the saved value. See [Apply migrations on push](#apply-migrations-on-push).                                                                                                                          |
| `skip_unchanged`      | Leave a function or frontend on its current deployment when the push would deploy the same code the same way. On until you turn it off. Omitting it keeps the saved value. See [Unchanged functions and frontends](#unchanged-functions-and-frontends).                                                         |

This is a full replace, except `apply_migrations` and `skip_unchanged`: send
every other field you want to keep.

## 5. Push

```bash
git push origin main
```

Volcano receives the webhook, records a deployment run for the commit, downloads
that exact commit, applies its migrations when `apply_migrations` is on, builds
one archive per function plus one for the frontend, and dispatches the deploys.
A function or frontend whose archive is
[unchanged](#unchanged-functions-and-frontends) since its live deployment stays
on it. Functions and the frontend deploy concurrently;
traffic stays on the live version until each new deployment is ready.

Watch the result through the project's deployment feed:

```bash
curl "https://api.volcano.dev/projects/$PROJECT_ID/deployments?limit=20" \
  -H "Authorization: Bearer $VOLCANO_TOKEN"
```

### Check deployment runs

Each push records a deployment run, which says whether the push deployed and,
when it did not, why. List the runs, newest push first:

```bash
curl "https://api.volcano.dev/projects/$PROJECT_ID/git-deployment-runs?limit=10" \
  -H "Authorization: Bearer $VOLCANO_TOKEN"
```

```json
{
  "data": [
    {
      "id": "3c9e7b1a-4f2d-4e8a-9b6c-1d0e2f3a4b5c",
      "status": "failed",
      "branch": "main",
      "commit_sha": "4f2a9c1d8e7b6a5f4e3d2c1b0a9f8e7d6c5b4a39",
      "apply_migrations": true,
      "skip_unchanged": true,
      "migration_runs": [
        {
          "id": "7f3a1c2e-5d4b-4a91-8c6f-2b1e9d0a4c73",
          "database": { "type": "database", "id": "0b9c3f5e-2a41-4d7e-9f0a-6c8e1d2b3a45", "name": "main_db" }
        }
      ],
      "error": {
        "code": "migration_failed",
        "message": "migration run failed: run 7f3a1c2e-5d4b-4a91-8c6f-2b1e9d0a4c73 on database main_db (migration_failed): migration 002_add_notes_pinned.sql failed at line 1 (SQLSTATE 42601); it failed in rehearsal, so production was not changed"
      },
      "created_at": "2024-01-01T00:00:00Z",
      "started_at": "2024-01-01T00:00:02Z",
      "completed_at": "2024-01-01T00:01:10Z"
    }
  ],
  "limit": 10,
  "has_more": false
}
```

Filter with `status` or `branch`, and page with `cursor` set to the previous
response's `next_cursor`. Get one run at
`GET /projects/{id}/git-deployment-runs/{runId}`. Project access tokens can read
runs, including read-only ones.

| `status`     | Meaning                                                                                                                 |
| ------------ | ----------------------------------------------------------------------------------------------------------------------- |
| `pending`    | Waiting for a worker, or for the project's previous run to finish                                                       |
| `running`    | Applying migrations or deploying                                                                                        |
| `succeeded`  | Every deployment the run dispatched succeeded, every resource was unchanged, or the commit only had migrations to apply |
| `failed`     | Stopped; `error` says why                                                                                               |
| `superseded` | A newer push replaced the run before it started                                                                         |
| `skipped`    | Nothing to deploy; `error` says why, such as `nothing_to_deploy` or `auto_deploy_disabled`                              |

Other runs have no `error`. A failed run's `error.code` is one of the
following. The four migration codes stop the push before anything deploys.

| Code                       | Cause                                                                                                                                                                                                                                                                                                                                                                                                                          |
| -------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `migration_failed`         | A migration run failed for any reason, such as a file or `connection_failed`, or refused the commit's files. `message` names the run, its database, and its own code, or the refused file.                                                                                                                                                                                                                                     |
| `migration_invalid_layout` | `volcano/migrations/` does not map onto the project's databases. `message` names the directory or file.                                                                                                                                                                                                                                                                                                                        |
| `migration_timeout`        | The commit's migrations had not finished two hours after the push arrived.                                                                                                                                                                                                                                                                                                                                                     |
| `feature_unavailable`      | The run applies migrations where they are not available. Turn `apply_migrations` off to deploy without them.                                                                                                                                                                                                                                                                                                                   |
| `source_invalid`           | Volcano refused the commit's source or `volcano-config.yaml`, such as a repository over a [limit](#limits). `message` says what to fix. Pushing the same commit again fails the same way.                                                                                                                                                                                                                                      |
| `child_deploy_failed`      | A function, frontend, or Sandbox deployment failed. The deployment feed has a function's or frontend's error; `GET /projects/{id}/sandboxes/{sandboxId}/deployments` has a Sandbox's.                                                                                                                                                                                                                                          |
| `child_deploy_not_started` | A function or frontend deploy failed before it recorded a deployment, such as a frontend whose previous deployment was still in progress, or a first deploy that failed and removed what it created. `message` names it and, when Volcano has one, the reason. Push again to retry.                                                                                                                                            |
| `deploy_refused`           | Volcano refused to deploy the commit for a reason a retry cannot fix, such as a function or frontend over a plan limit, a function whose kind changed, invocation settings a function cannot have, or a Sandbox it cannot run. `message` names the function, frontend, or Sandbox and the reason when Volcano has them. Push again once the cause is fixed.                                                                    |
| `typescript_not_compiled`  | A function holds TypeScript but no entry Volcano can compile, such as a `checkout/` directory with only `src/index.ts`. The rest of the push deployed. `message` names the functions; put each handler in `index.ts` at the top of its directory, or remove a shipped `index.cjs`, `index` file or `index/` directory beside it, and push again. When a deployment also failed, the run reports `child_deploy_failed` instead. |
| `deploy_failed`            | A temporary failure outlasted Volcano's retries, or Volcano could not deploy the commit for a reason of its own. Push again to retry.                                                                                                                                                                                                                                                                                          |
| `max_attempts_exhausted`   | The deployment failed after repeated attempts. Push again to retry.                                                                                                                                                                                                                                                                                                                                                            |
| `owner_not_active`         | The project owner's account can't deploy right now, so nothing new from the push deployed. No new deploy or migration run started; what an earlier attempt already deployed or migrated stays, so the schema can be ahead of the deployed code. Reactivating the owner's account restores deployment eligibility; push again to deploy.                                                                                        |
| `project_deleting`         | The project is being deleted, so nothing new from the push deployed. What an earlier attempt deployed or migrated stays until the deletion removes it.                                                                                                                                                                                                                                                                         |

A Vercel project import that fails reports its deployment run's code as its own `error_code`.

### Deploy without pushing

Start a run of the production branch's latest commit without pushing, such as
right after connecting a repository that already has commits, or to deploy
again what is already there:

```bash
curl -X POST "https://api.volcano.dev/projects/$PROJECT_ID/git-deployment-runs" \
  -H "Authorization: Bearer $VOLCANO_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"force": true}'
```

The response is `202` with the run, in the same shape the list above returns,
and you follow it the same way. Volcano reads the branch's latest commit
through the project owner's GitHub connection and queues it exactly as a push
of that commit would: under the same deploy settings, superseding a queued
older run. Unlike a push, it deploys even while `auto_deploy_enabled` is off.

The body is optional. `force` defaults to `false`; `true` deploys every
configured function and frontend, even those a push would leave on their
current deployment because they are unchanged, and the run reports
`skip_unchanged: false`.

The request is safe to retry. While a run for the same commit is queued or
running, it queues nothing and returns that run. A run of the same commit
that already ended does not block a new one, which is how you deploy a
commit again. A request with `force: true` is refused with
`git_deployment_run_in_progress` instead when the queued or running run leaves
unchanged resources alone; retry once that run ends.

Use your account token or a project access token that is not read-only; a
read-only token gets `403`.

Each request reads the branch through the project owner's GitHub token, so it
counts against the same hourly budget as
[checking that the owner can push](#check-that-the-owner-can-push): 120 requests
per project and 600 per owner across their projects. Over it, the request is
refused with `429` before GitHub is asked.

Refusals carry a `code`:

| Status | `code`                           | Cause                                                                                                                                   |
| ------ | -------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------- |
| `400`  | `feature_unavailable`            | This Volcano environment does not deploy from Git                                                                                       |
| `403`  | `git_repository_access_lost`     | The project owner's GitHub connection or the Volcano GitHub App no longer reaches the repository. Grant access again, then retry        |
| `404`  | `git_connection_not_found`       | The project has no repository connected. A `404` without a `code` means the project was not found                                       |
| `409`  | `git_reconnect_required`         | The project owner's GitHub connection is missing or expired. The owner reconnects GitHub, then retries                                  |
| `409`  | `git_deployment_run_in_progress` | A forced request met a queued or running run of the same commit that leaves unchanged resources alone. Retry once it ends               |
| `409`  | `git_connection_changed`         | The repository connection changed while the run was being queued. Retry                                                                 |
| `422`  | `git_branch_not_found`           | The production branch does not exist in the repository, or the repository has no commits                                                |
| `429`  | `git_rate_limited`               | The hourly budget of GitHub reads with the project owner's token is used up, or GitHub rate limited the read. Retry after `Retry-After` |
| `503`  |                                  | Volcano could not check that budget, so it did not ask GitHub. Retry after `Retry-After`                                                |

From the CLI, run [`volcano git deploy`](/cli/git#deploying-without-a-push).

## What a push deploys

A push deploys **code**: the functions under `volcano/functions/` and the
configured frontend. With `apply_migrations` on, it applies the database
migrations under `volcano/migrations/` first. It does not apply the rest of your
project configuration.

| Concern                                                                 | Applied on push?                                             | How to change it                                                                   |
| ----------------------------------------------------------------------- | ------------------------------------------------------------ | ---------------------------------------------------------------------------------- |
| Function source                                                         | Yes                                                          | Push                                                                               |
| Frontend source                                                         | Yes                                                          | Push                                                                               |
| Function invocation settings (`visibility`, modes, OpenAPI metadata)    | Yes, from `volcano-config.yaml`                              | Push, or `volcano cloud config deploy`                                             |
| Function kind (`standard` or `durable`)                                 | Yes, from `volcano-config.yaml`, on the push that creates it | Fixed once created                                                                 |
| Function variable scope (`variable_scope`, `variables`)                 | Yes, from `volcano-config.yaml`                              | Push, or `volcano cloud config deploy`                                             |
| Database migrations (`volcano/migrations/`)                             | With `apply_migrations` on, before anything deploys          | Push, or a [tracked migration run](../guides/migrations.md)                        |
| Variables, buckets, auth, OAuth, email templates, schedulers, databases | No                                                           | `volcano cloud config deploy` — see the [configuration manifest](configuration.md) |

Variables are read at build and run time from the project, so a variable you
change through the API or the dashboard applies to the next deployment without a
code change.

A function that declares a variable the project does not have, or whose
environment exceeds the size limit, fails the run on the first attempt without
retrying. Define the variable or shrink the environment, then push the commit again.

### volcano-config.yaml

Auto-deploy reads `volcano-config.yaml` relative to the build root, falling back
to `volcano/volcano-config.yaml` (the `volcano init` location) only when the outer
file is absent. It applies the settings
that belong to the resources it deploys: function kind, visibility, invocation/auth modes, and OpenAPI metadata:

```yaml
version: 1
functions:
  - name: hello
    visibility: public
    invocation_mode: http
    http_auth_mode: none
    openapi_spec:
      openapi: 3.1.0
      info: { title: Hello webhook, version: 1.0.0 }
      paths: {}
  - name: order-workflow
    kind: durable
```

### Deploying durable functions from a repository

Durable functions live under `volcano/functions/` alongside standard ones and
are declared with `kind: durable`. Omitting `kind` means `standard`, so a
manifest written before durable functions existed keeps deploying unchanged.

A function's kind is fixed when it is created. The declared kind therefore
applies on the push that creates the function, and on every later push it is
checked rather than applied — a manifest that changes `kind` for a function that
already exists fails the run instead of silently deploying the wrong kind. To
change a kind, migrate to a new function name.

If your repository has only `volcano/volcano-config.yaml`, check its `kind` values
against your deployed functions before pushing. Kind conflicts are checked before
migrations and resource dispatch; the deploy path still rechecks concurrent changes.

An unrecognised `kind` fails the run without retrying, the same as any other
unusable manifest. That is deliberate: defaulting it would create a resource
your repository does not describe, and no later push could correct it.

Invocation settings are current function state, not properties of a code version:
the declared values take effect when Volcano processes the push, before any code
deploys and regardless of whether that code deploy later succeeds. That is the
same behavior as `volcano cloud config deploy` and
`volcano cloud functions update <name> --visibility <level>`, which also flip it
immediately. A function the commit creates gets its declared settings as the
function is created. If a function's deploy fails while Volcano is still
starting the push's deploys, that function keeps its previous settings, since
its previous code still serves. The push's other
functions get theirs before the run fails, unless the run was canceled or timed
out or the settings write itself failed; then they keep their previous settings
until the next successful push. A push that would take a function with
[Frontend Function routes](../frontends/function-routes.md) out of `public` or
HTTP mode is refused before anything deploys; remove the routes first.

Precedence is fixed: the project's deploy settings decide **whether** a resource
deploys, and the manifest fills in **details** for the resources that do. A
function listed in the manifest but absent from `volcano/functions/` is not
created, and the manifest cannot switch on a frontend that `frontend_name` does
not name.

Every other section of the manifest is ignored by auto-deploy and still requires
`volcano cloud config deploy` — those sections sync destructively (entries
absent from the file are deleted) and can carry secrets, which is not something
a `git push` should do implicitly.

If both files exist, the build-root file wins and the nested file is ignored;
their contents are not merged. An invalid or unreadable selected file fails with
`source_invalid` without falling back. Only the selected manifest must be a
regular file without linked parent directories. An unused nested manifest or
linked `volcano/` directory does not invalidate an outer manifest; source and
migration link checks still apply independently.

A manifest that is present but unusable fails the run without retrying, rather
than deploying with its settings silently dropped: malformed YAML, an empty
file, an unsupported `version`, a function entry with no `name` or a duplicate
one, a function `variables` key with no value, such as a bare `variables:` or
`variables: null`, a file over 4 MiB, or a link rather than a regular file.
`volcano cloud config deploy` rejects the same file. A push also fails without
retrying when Volcano can't read its `volcano-config.yaml`: YAML with a mapping
key that isn't a scalar, such as a list or an alias used as a key, with the
same key twice in one mapping, or with a `%TAG` directive, or YAML that takes
more to read than its size allows.

### Stop deploying a legacy frontend

Run `volcano git frontend --none`, or send the saved settings with
`frontend_name` explicitly set to `""` and omit
`frontend_app_root`. Keep auto-deploy and function deployment enabled in Git mode.
This stops future legacy frontend deployments without deleting the serving
frontend or changing the project's Git mode. Delete the frontend separately if
it should stop serving. Frontends declared in `.volcano/source-layout.json` are
selected by that file independently; remove their mappings to stop deploying them.

## Apply migrations on push

Turn on `apply_migrations` and each push applies the commit's pending
migrations before it deploys anything, so new code never runs against the old
schema.

Turning it on lets anyone who can push to the production branch run any SQL on
your databases as the database owner. A migration file can read, change, or
delete data as well as the schema, and row-level security does not stop it.
Before you turn it on,
[protect the production branch](https://docs.github.com/en/repositories/configuring-branches-and-merges-in-your-repository/managing-protected-branches/about-protected-branches)
and require pull request reviews, so every migration is reviewed before it
reaches that branch.

From the CLI, turn it on with:

```bash
volcano git migrations on
```

It asks you to confirm; `--yes` skips the prompt, for CI and agents.
`volcano git migrations off` turns it off, and `volcano git status` shows it.

Over the API, the settings `PUT` is a full replace, except `apply_migrations` and
`skip_unchanged`. In platform
mode, omitting `frontend_name` clears it. In Git mode, stopping the selected
legacy frontend requires an explicit `"frontend_name": ""`; omission is refused.
Read the saved settings first:

```bash
curl "https://api.volcano.dev/projects/$PROJECT_ID/git-deploy-settings" \
  -H "Authorization: Bearer $VOLCANO_TOKEN"
```

Then send them back with `apply_migrations` on. With the settings from step 4:

```bash
curl -X PUT "https://api.volcano.dev/projects/$PROJECT_ID/git-deploy-settings" \
  -H "Authorization: Bearer $VOLCANO_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{
    "auto_deploy_enabled": true,
    "deploy_functions": true,
    "frontend_name": "web",
    "frontend_app_root": "web",
    "apply_migrations": true
  }'
```

Pushes read the same migration history as tracked runs from the API or
`volcano cloud databases migration apply`, so files those applied are skipped.
If the database holds migrations applied without tracking, by hand, with
`migration up`, or with `--with-migrations` from a CLI before tracked runs,
[record a baseline](../guides/migrations.md#adopt-an-existing-database-with-a-baseline)
of those files before you turn `apply_migrations` on. Without one, the first
push treats every file as pending: DDL that already ran fails its rehearsal,
and a file that succeeds again, such as an `INSERT`, applies a second time.

Each push then:

1. Reads the `.sql` files under `volcano/migrations/` in your build root. Lay
   them out as for any [tracked run](../guides/migrations.md#write-migration-files):
   at the top level for a project with one database, or in a directory named
   for each database. When `volcano/migrations/` holds no SQL files, a push
   reads the `<timestamp>_<name>.sql` files directly under
   `supabase/migrations/` instead, for the project's one database, under their
   own names. Their timestamps already sort in the order they should run.
2. Starts a [tracked migration run](../guides/migrations.md#what-a-run-does)
   for each database the commit has files for, with `source: git_deploy` and
   the commit's `commit_sha`. Files the database already applied are skipped;
   the pending ones are rehearsed, backed up, and applied.
3. Deploys the functions and frontend once every run has succeeded. A commit
   that changes only migrations ends there, as a successful deploy.

If a run fails, nothing from the push deploys and the live version keeps
serving. The push's [deployment run](#check-deployment-runs) fails with code
`migration_failed` whatever the migration run's own code, which its message
names, and lists the migration run it started on each database in
`migration_runs`. It also carries `migration_failure`: the failed migration
run, the first by database name when several failed, and the file whose SQL
failed, with the database's message, SQLSTATE and line:

```json
{
  "migration_failure": {
    "migration_run_id": "7f3a1c2e-5d4b-4a91-8c6f-2b1e9d0a4c73",
    "database": { "type": "database", "id": "0b9c3f5e-2a41-4d7e-9f0a-6c8e1d2b3a45", "name": "main_db" },
    "error": {
      "code": "migration_failed",
      "message": "migration 002_add_notes_pinned.sql failed at line 1 (SQLSTATE 42601); it failed in rehearsal, so production was not changed"
    },
    "file": {
      "name": "002_add_notes_pinned.sql",
      "error": { "message": "syntax error at or near \"ADD\"", "sqlstate": "42601", "line": 1 }
    }
  }
}
```

`file` is absent when the run failed before any file's SQL did, such as for
`checksum_mismatch`; `error.message` then names the files. `volcano git deploy`
prints the failed file the same way. Get the whole migration run for the
[reason](../guides/migrations.md#why-a-run-failed) and every file's outcome:

```bash
curl "https://api.volcano.dev/projects/$PROJECT_ID/databases/main_db/migration-runs/7f3a1c2e-5d4b-4a91-8c6f-2b1e9d0a4c73" \
  -H "Authorization: Bearer $VOLCANO_TOKEN"
```

```json
{
  "id": "7f3a1c2e-5d4b-4a91-8c6f-2b1e9d0a4c73",
  "database": { "type": "database", "id": "0b9c3f5e-2a41-4d7e-9f0a-6c8e1d2b3a45", "name": "main_db" },
  "status": "failed",
  "phase": "rehearse",
  "source": "git_deploy",
  "commit_sha": "4f2a9c1d8e7b6a5f4e3d2c1b0a9f8e7d6c5b4a39",
  "error": {
    "code": "migration_failed",
    "message": "migration 002_add_notes_pinned.sql failed at line 1 (SQLSTATE 42601); it failed in rehearsal, so production was not changed"
  },
  "files": [{ "name": "002_add_notes_pinned.sql", "outcome": "failed" }],
  "warnings": [],
  "created_at": "2024-01-01T00:00:00Z",
  "updated_at": "2024-01-01T00:01:10Z"
}
```

Fix the file and push again. A push also deploys nothing when its files cannot
start a run: a directory that names no database in the project, top-level files
in a project with several databases, a file a run refuses, such as a malformed
name, a link, a file over 1 MiB, or a directory nested more than one level, or
a database over its storage allowance. No migration run is recorded for that
database, and the deployment run's `error` names the reason:

```json
{
  "code": "migration_invalid_layout",
  "message": "invalid migrations layout: volcano/migrations/billing/ names no database in the project"
}
```

A push starts its databases' runs one at a time, in name order. When a later
database's files are refused, a run already started for an earlier database
still applies, though nothing from the push deploys. The deployment run's
`migration_runs` lists it.

While another run holds a database, the push waits for it. A push waits for its
migrations for up to two hours from when it arrived, which can include time
queued behind the project's previous push, then fails without deploying. A run
it started keeps going and can still apply after that, while the live version
keeps serving the previous code. Once the run has finished, push again: the
next push finds the files already applied and deploys the code written for
them.

A push starts a migration run only while the project owner's account is
`active`, as starting a run through the API requires. While the account is
`read_only` or `inactive`, a push starts no migration run, deploys nothing, and
fails with code `owner_not_active`, with or without `volcano/migrations/`. A run
an earlier attempt of the push started before the account changed fails with
`owner_not_active` too: before it applies, or before its next file while it
applies. Under the plan's limits hold, an apply under way finishes its files,
as [Apply migrations with a tracked
run](../guides/migrations.md#apply-migrations-with-a-tracked-run) describes.
Either way the push deploys none of the commit's code and fails with
`owner_not_active`. Schema changes an earlier run applied stay, so the schema
can be ahead of the deployed code; the run's message says so, and it lists the
migration runs it started.

Nothing retries a push that failed with `owner_not_active`, and there is no
redeploy route: once the account is `active` again, push again. That push skips
the files already applied and deploys the code written for them.
[Plans and limits](../guides/plans-and-limits.md) explains how a `read_only`
account returns to `active`. Until then the owner cannot change Git deploy
settings either: `PUT .../git-deploy-settings` answers `403` for a `read_only`
account, and an `inactive` account's credentials answer `401`. Turning
`apply_migrations` off does not let a push deploy in the meantime.

Applying migrations needs the `databases.migrations`
[capability](../api-reference/overview.md#capabilities). Where it is
unavailable, turning on `apply_migrations` answers `400` with code
`feature_unavailable`, and a push that would apply migrations deploys nothing.
Turn `apply_migrations` off to deploy without them. While the owner's account
is `active`, turning it off, or sending back a saved `true` with other
settings, always works.
A commit without `volcano/migrations/` deploys either way.

`apply_migrations` is not part of [`volcano-config.yaml`](configuration.md).
Like the other Git deploy settings, only this endpoint sets it, so a commit
cannot grant itself the right to change your production schema.

## Deployment behavior

**Only the production branch deploys.** Pushes to other branches, tag pushes,
and branch deletions are ignored. Preview deployments for branches and pull
requests are not available yet.

Projects that [export source to GitHub](export-to-git.md) pin the production
branch confirmed at export time. A later GitHub default-branch change does not
move production. After handover, set a different production branch explicitly
before pushing it; branch changes are frozen while export is in progress.

**Latest wins.** While a run is pending, a newer push to the same branch
supersedes it — the older run is marked `superseded` and never deploys a commit
you have already moved past. A run that is already executing is allowed to
finish.

**Queued runs belong to one connection.** Changing the repository, production
branch, or root directory invalidates runs waiting to execute. Switching away
and back to the same repository still invalidates them. Push again to deploy
from the current connection.

**Same commit, once.** Re-delivering the same webhook, or pushing the same
commit while a run for the same connection is still pending or running, does not
create a second deployment. Changing the connection allows a fresh run of that
commit. Pushing that commit again after the earlier run reached a terminal
state starts a new run, which deploys whatever is not already live from it,
so you can retry a failed deploy by re-pushing. Resources the earlier run did
deploy stay [unchanged](#unchanged-functions-and-frontends).

**Unchanged functions and frontends stay on their current deployment.** A
push redeploys only the functions and frontends whose content or deploy
settings changed. See
[Unchanged functions and frontends](#unchanged-functions-and-frontends).

**A frontend served by a promoted [preview](../frontends/previews.md) is not
deployed.** The push fails the frontend's deployment with an error that says to
roll back to the frontend's own build first. Roll back, then push again.

**A push deploys only while the project owner's account is active.** Otherwise
the run deploys nothing new and fails with code `owner_not_active`. Deploys and
migration runs an earlier attempt of the run already started still finish and
stay, and the run's message says so. Reactivating the owner's account restores deployment
eligibility; push again to deploy. A push to a project being deleted fails the
same way, with code `project_deleting`.

**Runs are skipped, not failed,** when there is nothing to do: auto-deploy is
off, the project was disconnected or its binding changed before execution, the
project was deleted, or the commit contains no deployable resource, no
migrations to apply, and no TypeScript function without an entry, with no required
frontend source missing. A frontend that `.volcano/source-layout.json` names
and Volcano can't build is left out while it isn't live, so it doesn't count as
something to deploy; once it is live, the run fails with `source_invalid`
instead. A frontend selected with `frontend_name` that cannot be found fails
with `source_invalid` before anything deploys.

## Unchanged functions and frontends

A push leaves a function or frontend on its current deployment when it would
deploy exactly what that deployment already runs, the same way. A commit that
changes only the frontend does not rebuild your functions, and a commit that
changes one function does not redeploy the others. Volcano decides from the
content of what it would deploy, not from the paths the commit touched, so a
force push, a squash, or a missed webhook cannot make it skip a change.

When in doubt, Volcano deploys. Anything it cannot read or compare, and any
error while comparing, deploys the resource as before.

### What counts as changed

**A function** is compared by a digest of the archive the push would upload:
the function's own files, every shared file or directory whose name starts with
`_` under `volcano/` and `volcano/functions/`, and the dependency manifests it
installs from. The function stays only when all of these hold:

- its live deployment succeeded, has nothing pending, and was built by a push
  or a verified commit from the repository connected now;
- that deployment was built from a byte-identical archive, by the same version
  of Volcano's function build;
- the runtime, handler, kind, memory, timeout, disk, regions, and variable
  scope are the same as the push would set;
- no project variable was created, changed, or deleted since that deployment,
  and the function's variable scope did not change;
- no promoted [preview](../frontends/previews.md) serves it.

**A frontend** is compared by a digest of every file its archive holds: the
whole build workspace except `node_modules`, `vendor`, `.git`, and `.volcano`.
It stays only when its live deployment compiled its own source from a push or a
verified commit of the repository connected now, with the same files, app root,
framework, build, build variable values, sizing, and regions, and no promoted
preview serves it.

Sandboxes deploy on every push, as before. Migrations already apply once per
file: a push applies only the files the database's history does not record.

### What redeploys everything

Expect a push to redeploy resources whose own code did not change when:

- **shared code changes.** Every function's archive holds the `_`-prefixed
  shared files, so changing one redeploys every function;
- **a frontend builds from the project root.** Its archive holds `volcano/`,
  so a push that changes only functions or migrations rebuilds it too;
- **a variable changes.** After any project variable is created, changed, or
  deleted, every function redeploys on the next push. A frontend rebuilds when
  the values of the variables its build reads changed;
- **a resource was deployed some other way since the last push.** A direct
  deploy, a redeploy, or a rollback leaves a deployment the next push does not
  recognize, so the push puts the repository's code back;
- **Volcano changes how it builds.** A change to the function or frontend build,
  or to the SDK a durable function's build installs, redeploys each resource
  once;
- **it is the first push after you connect a repository**, or after Volcano
  began recording what it compares. A resource a template installed, or one
  built before the project connected to its current repository, deploys once
  and is compared from then on.

### Check what a push left alone

A function or frontend left alone gets no new deployment: the
[deployment feed](../guides/deployment-source.md) shows nothing new for it, and
its current deployment keeps serving. The run records it as unchanged and
counts it as a success, so a push that changes nothing ends `succeeded`. The
run's `skip_unchanged` says whether it asked to leave unchanged resources
alone; the run API does not list them per resource.

### Turn it off

`skip_unchanged` is on for every project. Turn it off to deploy every function
and frontend on every push. The settings `PUT` is a full replace, so read the
saved settings first and send them back with `skip_unchanged` off; omitting
`frontend_name` in platform mode stops deploying the frontend. With the
settings from step 4:

```bash
curl -X PUT "https://api.volcano.dev/projects/$PROJECT_ID/git-deploy-settings" \
  -H "Authorization: Bearer $VOLCANO_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{
    "auto_deploy_enabled": true,
    "deploy_functions": true,
    "frontend_name": "web",
    "frontend_app_root": "web",
    "skip_unchanged": false
  }'
```

A run snapshots the setting when the push arrives.

Skipping takes effect only where the `git_deploy.skip_unchanged` capability is
available. Check [`GET /capabilities`](../api-reference/overview.md#capabilities); elsewhere every push deploys every function
and frontend, and the setting still reads and saves.

## Deploying directly while connected

Connecting a repository does not disable the CLI or the dashboard. A connected
project still accepts `volcano cloud functions deploy` and every other direct
deploy, and those deploys take effect immediately.

They are not durable, though, and the two ways they can go are opposite:

- **A resource that also exists in the repository is reverted by the next
  push.** The push redeploys it from the commit, discarding what you uploaded,
  even when the commit did not change it.
  Nothing warns you at upload time, and the revert looks like an ordinary
  deployment.
- **A resource that does not exist in the repository survives.** Pushes never
  delete resources that are missing from the commit, so a function you only
  ever deployed directly keeps running — and keeps not being in your repo.

Treat the repository as the source of truth for anything you want to keep. Use
direct deploys for throwaway iteration, and commit the change once you want it
to stick.

**Telling them apart after the fact.** Every deployment records
`deploy_source`, so a project's history distinguishes a push (`git`) from a
direct deploy (`cli`, `web`, `api`). Read it on each item in the
[deployment feed](../guides/deployment-source.md) when a resource is not what you
expect — the endpoint has no `deploy_source` query filter:

```bash
curl -H "Authorization: Bearer $VOLCANO_TOKEN" \
  "https://api.volcano.dev/projects/$PROJECT_ID/deployments?limit=20"
```

A `git` entry after your direct deploy is the revert.

## See deployments on GitHub

Volcano records each deployment run on GitHub as a deployment of the run's
commit, so the repository's Environments panel and the commit page show what
deployed. The environment is `Production`, or `Production – <project name>`
when other Volcano projects deploy from the same repository, so each project
keeps its own history. GitHub shows these statuses:

| Status | When |
| --- | --- |
| `in_progress` | The run started deploying. Description `Deploying` |
| `success` | The run succeeded. The description counts what deployed and what stayed unchanged, such as `Deployed 2, unchanged 1` |
| `failure` | The run failed because of the commit or the project, such as `source_invalid` or `child_deploy_failed`. The description is `Failed:` and a fixed text for the run's error code |
| `error` | The run failed on Volcano's side (`deploy_failed` or `max_attempts_exhausted`). Pushing again may succeed |
| `inactive` | The run started, then had nothing to deploy: `Nothing deployed: no deployable resources for the commit` |

Anyone who can read the repository sees these descriptions, so they never
carry the run's own message. A failure because of the owner's account or the
project's deletion reads only `Failed: nothing from this push deployed`. A
fixed text longer than GitHub's 140 characters keeps its first clause. For the
detail, follow the status's log link, or read the
[deployment run](#check-deployment-runs).

Only a run that starts deploying creates a GitHub deployment. A run refused
before then creates none: auto-deploy is off, a newer push superseded it, the
owner's account can't deploy, or the project is being deleted.

Each status links back to Volcano. The deployment's log link opens the
project's Git settings in the dashboard. On `success`, the environment URL is
the default URL of the project's first serving frontend, by name; a custom
domain is not used, and a project without a frontend has no environment URL.

This needs the Volcano GitHub App's **Deployments** permission (read and
write) on the installation that reaches the repository. If the installation
has not granted it, for example because it was installed before the App asked
for it, Volcano records nothing on GitHub and does not tell you; approve the
App's updated permissions in the installation's settings on GitHub to turn it
on.

Recording on GitHub never affects the run. Volcano sends each status once, in
the background: a status GitHub refuses or that fails is not retried, and it
never delays, retries, or fails the deployment. A GitHub status can therefore
be missing or stale; the run's own `status` is the record to trust.

## Make Git the only source of truth

An ordinary production-branch push deploys the repository but does not disable
direct platform deploys. To move source ownership to Git, follow [Export your
source to GitHub](export-to-git.md). Export initializes a new empty repository,
observes its root push, and disables direct source deploys only after that push
or a newer production push deploys successfully.

## Check that the owner can push

Volcano writes to a connected repository for a project, such as opening a pull
request, only where the project owner's GitHub account can push. An app or
agent acting on the project can ask the same question before it plans a
change:

```bash
curl -H "Authorization: Bearer $VOLCANO_TOKEN" \
  "https://api.volcano.dev/projects/$PROJECT_ID/git-connection/owner-push"
```

```json
{ "repository_id": 123456789, "can_push": true }
```

The check is always about the project's connected repository; it takes no
repository argument. A project access token can call it, including a
`read_only` one, and so can the [MCP](../interfaces/mcp.md) tool
`get_git_owner_push`. When `can_push` is `false`, `reason` says why:

| `reason`                   | Meaning                                                     | Fix                                                                   |
| -------------------------- | ----------------------------------------------------------- | --------------------------------------------------------------------- |
| `owner_not_connected`      | The project owner has not connected a GitHub account        | The owner [connects GitHub](#1-connect-github)                        |
| `owner_reconnect_required` | The owner's GitHub connection expired or was revoked        | The owner connects GitHub again                                       |
| `repository_access_lost`   | The owner's GitHub account can no longer see the repository | Restore the owner's access, or connect a repository the owner can see |
| `no_push_permission`       | The owner can read the repository but not push to it        | Give the owner write access to the repository on GitHub               |

Other responses:

- `404`: the project has no repository connected. With code
  `feature_unavailable`, this deployment has no GitHub integration, as in local
  mode.
- `429` with `Retry-After`: checks that ask GitHub have an hourly budget for
  the project, and another for its owner across all their projects. Wait the
  seconds `Retry-After` gives.
- `503` with `Retry-After`: GitHub did not answer, or is rate limiting the
  owner's account. The check never answers `can_push: true` when it could not
  ask.

An answer can be a few seconds old. A repeated check within that time is
answered without asking GitHub again and does not count against the budget.

## Limits

Per deployment run:

| Limit                              | Value                                    |
| ---------------------------------- | ---------------------------------------- |
| Downloaded repository tarball      | 256 MiB compressed                       |
| Extracted repository               | 512 MiB total, 256 MiB per file          |
| Repository entries                 | 50,000                                   |
| Functions per commit               | 1,000                                    |
| Each generated deploy archive      | 256 MiB by default (operator-configured) |
| Total bytes packaged into archives | 1 GiB                                    |

Exceeding any of these fails the run with `source_invalid`, without retrying:
they are properties of the commit, not transient conditions.

## Troubleshooting

**Nothing happened after a push.** Find the commit in the project's
[deployment runs](#check-deployment-runs). A `skipped` or `failed` run
says why in `error`. No run for the commit means the push was not eligible:
check that it targeted the project's `production_branch` — read it back, don't
assume it is the repository's default — that `auto_deploy_enabled` is `true`,
and that the project is still bound to that repository
(`GET /projects/{id}/git-connection`).

**A push with migrations deployed nothing.** With `apply_migrations` on, a
failed migration stops the push. The commit's deployment run says why and lists
the migration runs it started, as in [Apply migrations on
push](#apply-migrations-on-push). A run that failed with `owner_not_active`
started no new migration run and deployed nothing new, because the project
owner's account is not `active`. Schema changes from a run an earlier attempt
started stay, so the schema can be ahead of the deployed code until you push
again.

**A function is missing.** It is probably being skipped by discovery. Confirm it
sits directly under `volcano/functions/` inside `root_directory`, that its name
is DNS-safe and not reserved, and that a directory function contains at least one
supported source file at its top. A TypeScript function directory needs its
handler in `index.ts`, `index.mts`, `index.cts`, or `index.tsx` at its top.

**The frontend did not deploy.** `frontend_name` must be set, and
`root_directory` + `frontend_app_root` must contain a `package.json`, or the
nearest `package.json` above it must build it with `next build <dir>`. A
`volcano init nextjs` project with `frontend_app_root: web` works this way. A
configured frontend that is not found fails the run with `source_invalid`
before migrations, configuration updates, or resource deployments start.
Correct the paths and push again. With `.volcano/source-layout.json`, each
frontend uses its declared workspace and app root instead. A listed frontend
Volcano can't build is left out, or refuses the push when it is live; see
[Exported projects with multiple frontends](#exported-projects-with-multiple-frontends).

**Signed-in users or anon keys get `404` from a function you deployed.** New
functions are `private`, which admits only service keys and schedulers and
looks missing to everyone else. An anon key on an `authenticated` function gets
`403` when it invokes by id, and `404` when it calls by name through an SDK.
Declare the level the function needs in `volcano-config.yaml`, such as
`visibility: authenticated` for functions your signed-in pages call, or set it
through the API. An entry that still says `public: false` sets `authenticated`
on every push; use `visibility: private` to keep a function private. The SDKs
remember a name that wasn't found for about 30 seconds, so a running client can
keep getting not-found for that long after you widen the level. See
[who can invoke a function](../functions/creating-functions.md#choose-who-can-invoke-it).

## Related

- [Import a GitHub repository](import-from-github.md) — create a new project
  from an existing repository and queue its first deployment
- [Configuration manifest](configuration.md) — the declarative
  `volcano-config.yaml` reference
- [Creating functions](../functions/creating-functions.md) — the same
  `volcano/functions/` layout, deployed from the CLI
- [Deploy a frontend](../frontends/deploy.md) — deploying a frontend without git
