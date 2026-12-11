---
title: 'Import a GitHub repository'
description: 'Create a new Volcano project from an existing GitHub repository: check what it deploys, then connect it and queue its first deployment.'
---

Import creates a new project from a GitHub repository you already reach through
the Volcano GitHub App. It connects the repository and branch, turns on
auto-deploy, and queues the first deployment of the branch head, so later
pushes deploy as described in [Deploy from GitHub](git-deploy.md).

```bash
curl -X POST "https://api.volcano.dev/imports/github/runs" \
  -H "Authorization: Bearer $VOLCANO_TOKEN" \
  -H "Content-Type: application/json" \
  -H "Idempotency-Key: import-storefront-1" \
  -d '{
    "connection_id": "9f1c2b7e-1f34-4a0d-9c7a-5b2f1d0e8a11",
    "source_id": "812345678",
    "project_name": "storefront",
    "target": "production",
    "branch": "main",
    "preflight_fingerprint": "sha256:5d1e…",
    "variables": [
      { "name": "STRIPE_SECRET_KEY", "value": "sk_live_…" }
    ]
  }'
```

An import takes three calls: list the repositories you can import, run a
preflight that reports what the branch head deploys, then start the import with
the preflight's fingerprint.

## Before you start

Connect GitHub and install the Volcano GitHub App on the account that owns the
repository, as in [Connect GitHub](git-deploy.md#1-connect-github). Read your
connection's `id` from `GET /user/git/connections`; every import call takes it
as `connection_id`. Volcano reaches the repository only through your own
connection and the App's installations it can see.

## List repositories

```bash
curl "https://api.volcano.dev/imports/github/sources?connection_id=$CONNECTION_ID" \
  -H "Authorization: Bearer $VOLCANO_TOKEN"
```

```json
{
  "sources": [
    {
      "id": "812345678",
      "name": "acme/storefront",
      "account_id": "acme",
      "framework": "",
      "repository": {
        "installation_id": 52001234,
        "account_login": "acme",
        "full_name": "acme/storefront",
        "default_branch": "main",
        "private": true,
        "empty": false
      }
    }
  ]
}
```

The list holds every repository of every installation your connection reaches.
`id` is the repository's numeric GitHub ID; send it as `source_id`. A
repository with `empty: true` has no commits and can't be imported.

## Check what the import deploys

Preflight changes nothing. It pins the branch to its head commit, prepares that
commit the way a deployment does, and reports what it found in `source_scan`:

```bash
curl -X POST "https://api.volcano.dev/imports/github/preflight" \
  -H "Authorization: Bearer $VOLCANO_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{
    "connection_id": "9f1c2b7e-1f34-4a0d-9c7a-5b2f1d0e8a11",
    "source_id": "812345678",
    "project_name": "storefront",
    "target": "production",
    "branch": "main",
    "root_directory": ""
  }'
```

| Field | Required | Description |
| --- | --- | --- |
| `connection_id` | yes | Your GitHub connection's `id`. |
| `source_id` | yes | The repository's `id` from the list. |
| `project_name` | yes | The new project's name: letters, digits, `_` and `-`. |
| `target` | yes | `production`. |
| `branch` | no | The branch to deploy. It becomes the project's production branch. Defaults to the repository's default branch. |
| `root_directory` | no | The directory holding the project, as in a monorepo. Empty or omitted means the repository root. It becomes the project's root directory. A deployment receives only this directory. |
| `app_root` | no | The Next.js app's directory, relative to `root_directory`, when the root directory holds a workspace that installs the app. Empty or omitted means the app at the root directory. It becomes the frontend's app root. A repository with `.volcano/source-layout.json` takes none. |

The response is an import report. The parts that matter for a GitHub
repository:

```json
{
  "provider": "github",
  "readiness": "importable",
  "fingerprint": "sha256:5d1e…",
  "source_scan": {
    "repository_id": 812345678,
    "repository_full_name": "acme/storefront",
    "installation_id": 52001234,
    "branch": "main",
    "commit_sha": "6f2b1c9a4e8d3f7b0a5c2e9d1f4b8a6c3e7d0b25",
    "root_directory": "",
    "app_root": "",
    "functions": [
      { "name": "checkout", "runtime": "nodejs22.x", "kind": "standard" }
    ],
    "frontends": [
      { "name": "storefront", "workspace": "", "app_root": "", "framework": "nextjs", "supported": true }
    ],
    "migrations": [
      { "database": "", "files": ["001_create_orders.sql"] }
    ],
    "migrations_directory": "volcano/migrations",
    "sandboxes": [],
    "unsupported": [],
    "deployable": true,
    "candidates": [
      { "root_directory": "admin", "app_root": "", "reasons": ["nextjs_app"] }
    ]
  },
  "findings": [
    {
      "code": "github.migrations_on_first_deploy",
      "resource": { "kind": "git_repository", "name": "acme/storefront" },
      "disposition": "manual",
      "impact": "warning",
      "message": "Found 1 SQL files under volcano/migrations. With deploy_migrations on, the first deployment applies them before anything deploys; a failed migration deploys nothing. The import creates the database they run against: main.",
      "remediation": "Turn deploy_migrations on to apply them, or leave it off and apply them later; baseline them instead if the database will already have this schema."
    }
  ]
}
```

### What preflight finds

- **Functions** come only from `volcano/functions`, with the same
  [layout rules](git-deploy.md#repository-layout) as a push. A `functions/`
  directory at the root directory is listed as unsupported, never deployed.
  So is a function directory holding TypeScript but no entry the build
  compiles. In a repository without a `volcano/` directory, an `api/`
  directory at the root directory that holds functions written for Vercel
  (`.js`, `.mjs`, `.ts`, `.tsx` or `.py` files) is listed as one unsupported
  item, `api`, never deployed. To deploy them, move each one under
  `volcano/functions` and set `invocation_mode: http` for it: a function in
  HTTP mode runs most Vercel request handlers without changes (see
  [Export a request handler](../functions/invoking-functions.md#export-a-request-handler)).
  A dynamic route such as `api/users/[id].js` reads its parameter from the
  request path instead (see
  [Path parameters](../functions/invoking-functions.md#path-parameters)).
- **Frontends:** without `.volcano/source-layout.json`, the app at the root
  directory, or at `app_root` below it, is the one frontend, named after the
  project (or `web` when the project name isn't a valid frontend name). With a
  source layout, every frontend it names is listed. A frontend has
  `supported: false` only when Volcano can tell the
  [frontend build](../frontends/deploy.md) would refuse it: there is no app at
  its path; nothing marks it as a Next.js app (no `next` dependency,
  `next build` script, `next.config.*` file, or `app/` or `pages/` directory,
  at the top or under `src/`); no package declares `next` for the build to
  install; it holds more than one Next.js app and no app root picks one; or its
  Next.js version is one the build refuses. Without a source layout it is also
  unsupported when its dependencies can't be installed from the root directory
  alone, such as a `workspace:*` package of a workspace above it; the reason
  names the dependency and the `root_directory` and `app_root` that deploy it.
  Any other frontend
  has `supported: true`, and the build decides. A `package.json` at the root
  directory that names no framework beside functions is their dependency
  manifest and isn't listed.
- **Migrations** under `volcano/migrations` are listed per database. When it
  holds no SQL files, the `<timestamp>_<name>.sql` files directly under
  `supabase/migrations` are listed instead, for one database.
  `migrations_directory` names the directory read. Preflight checks them
  without a database, and reports each problem as a warning; see
  [Migrations](#migrations).
- **Unsupported items** are listed in `unsupported`, each with its path and
  reason, and as findings. The import leaves them out and deploys everything
  else, except a function holding TypeScript with no entry the build
  compiles, which blocks the import.

`deployable` is `true` when the commit holds at least one function or one
supported frontend. When it is `false`, `readiness` is `blocked` by the finding
`import.nothing_deployable`, whose message names what was found and whose
remediation names the first candidate, if there is one.

### Import an app from a monorepo

`candidates` lists other settings below the root directory that hold something
a deployment would deploy, so you don't have to guess where a monorepo keeps
its app. It is filled on every preflight of a repository without
`.volcano/source-layout.json`, whether or not the root directory deploys
anything:

| `reasons` | Meaning |
| --- | --- |
| `nextjs_app` | A Next.js app the frontend build supports, by the same checks as `frontends`. |
| `volcano_functions` | A `volcano/functions` directory with at least one function. |

A deployment receives only its root directory. An app that installs from a
pnpm, npm or Yarn workspace, such as `apps/web` depending on `workspace:*`
packages, is listed with the workspace root as `root_directory` and its own
directory as `app_root`, so the build installs the whole workspace. Any other
app, and a `volcano/functions` directory, is listed as its own
`root_directory`.

Preflight looks two directory levels below the root directory, and deeper for
members of a workspace the root directory declares in `package.json`
`workspaces` or `pnpm-workspace.yaml`. It skips `node_modules`, build output,
and directories whose names start with `.` or `_`, and lists at most 20
candidates, sorted by path. To import one, run preflight again with its
`root_directory` and `app_root`, and start the import with those fields and
the new report's fingerprint:

```bash
curl -X POST "https://api.volcano.dev/imports/github/preflight" \
  -H "Authorization: Bearer $VOLCANO_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{
    "connection_id": "9f1c2b7e-1f34-4a0d-9c7a-5b2f1d0e8a11",
    "source_id": "812345678",
    "project_name": "storefront",
    "target": "production",
    "root_directory": "",
    "app_root": "apps/web"
  }'
```

An unsupported frontend is left out of the import's first deployment. Its
`github.unsupported_frontend` finding is a warning; everything else deploys.
An unsupported frontend at the root directory isn't selected, so later pushes
don't deploy it until you make it an app Volcano can build and select it in the
project's [Git deploy settings](git-deploy.md#4-turn-on-auto-deploy). One that
`.volcano/source-layout.json` names is left out of later pushes until Volcano
can build it, as described in [Exported projects with multiple
frontends](git-deploy.md#exported-projects-with-multiple-frontends). Once it has
deployed, a later commit that makes it unbuildable fails that push with
`source_invalid`.

Two findings block the import, so `readiness` is `blocked` and the import
can't start: `github.unsupported_function` for a function holding TypeScript
with no entry the build compiles, since that would fail the first deployment,
and `import.nothing_deployable`. Add an entry such as `index.ts` or remove the
function, then run preflight again.

| Finding | Impact | Meaning |
| --- | --- | --- |
| `github.unsupported_frontend` | `warning` | A frontend that isn't deployed. |
| `github.unsupported_function` | `warning`, or `blocking` for TypeScript with no entry the build compiles | A function that isn't deployed. |
| `github.migrations_on_first_deploy` | `warning` | Migration files the first deployment applies with `deploy_migrations` on, and the databases the import creates for them. |
| `github.migrations_invalid` | `warning` | A migration file a run would refuse, such as a bad name or layout, named in `message`. Up to 20. |
| `import.nothing_deployable` | `blocking` | No function and no supported frontend. |

### Preflight errors

| Status | `code` | Cause |
| --- | --- | --- |
| `422` | `import_repository_empty` | The repository has no commits. |
| `422` | `import_branch_not_found` | The branch doesn't exist. |
| `422` | `import_source_invalid` | A deployment would refuse the commit, such as a missing `root_directory` or an invalid `volcano-config.yaml`, or `app_root` is set for a repository with `.volcano/source-layout.json`. `error` gives the reason. |
| `403` | | The App installation no longer has access to the repository. |
| `404` | | Your connection can't reach the repository through any installation, or the connection isn't yours. |
| `409` | | The GitHub connection must be reconnected. |
| `429` | `provider_rate_limited` | GitHub's rate limit. Retry shortly. |
| `429` | `import_check_in_progress` | Another preflight or start of yours is still preparing a repository. Retry after `Retry-After`, a few seconds. |

## Start the import

Send the preflight fields again with the report's `fingerprint` and an
`Idempotency-Key` header:

```bash
curl -X POST "https://api.volcano.dev/imports/github/runs" \
  -H "Authorization: Bearer $VOLCANO_TOKEN" \
  -H "Content-Type: application/json" \
  -H "Idempotency-Key: import-storefront-1" \
  -d '{
    "connection_id": "9f1c2b7e-1f34-4a0d-9c7a-5b2f1d0e8a11",
    "source_id": "812345678",
    "project_name": "storefront",
    "target": "production",
    "branch": "main",
    "preflight_fingerprint": "sha256:5d1e…",
    "variables": [
      { "name": "STRIPE_SECRET_KEY", "value": "sk_live_…" }
    ]
  }'
```

```json
{
  "id": "0b8e6f2a-3c4d-4e5f-8a9b-1c2d3e4f5a6b",
  "provider": "github",
  "source_id": "812345678",
  "destination_project_name": "storefront",
  "resource": { "type": "project", "id": "4f7d2c1a-9b8e-4d6f-a5c3-2e1b0d9f8a7c", "name": "storefront" },
  "deployment": { "id": "a1b2c3d4-e5f6-4a7b-8c9d-0e1f2a3b4c5d" },
  "status": "pending",
  "created_at": "2026-12-01T10:15:00Z",
  "updated_at": "2026-12-01T10:15:00Z"
}
```

| Field | Description |
| --- | --- |
| `preflight_fingerprint` | The `fingerprint` of the report you showed the user. |
| `variables` | Project variables to store before the first deployment, up to 500. Volcano reads nothing from the repository's env files. |
| `deploy_migrations` | Applies the repository's migrations on the first deployment and sets the project's `apply_migrations` Git deploy setting, so later pushes apply them too. The import creates the databases they need; see [Migrations](#migrations). Defaults to `false`. It lets anyone who can push to the branch run SQL as the database owner, so protect the branch first, as in [Apply migrations on push](git-deploy.md#apply-migrations-on-push). |
| `database_region` | With `deploy_migrations`, the region for the databases the import creates, such as `us-east-1`, from `GET /databases/regions`. Defaults to `us-east-1`. |

The import creates the project and connects it to the repository with:

- the selected branch as the production branch, and the selected root directory;
- auto-deploy and function deploys on;
- the frontend at the root directory or `app_root` selected, with that app
  root, when preflight reported it supported.

The project keeps accepting direct deploys from the CLI and API, as any
connected project does; see
[Deploying directly while connected](git-deploy.md#deploying-directly-while-connected).

Retrying with the same `Idempotency-Key` and body returns the same run. The same
key with a different body answers `409`. A push to the branch after preflight
changes its head, so the start answers `409` as stale: run preflight again and
show the user the new report.

### Start errors

| Status | `code` | Cause |
| --- | --- | --- |
| `400` | `import_variable_name_invalid` | A `variables` name isn't a valid variable name. `error` quotes it. Nothing is created. |
| `400` | `feature_unavailable` | `deploy_migrations` is `true` while database migrations are unavailable. |
| `422` | `import_database_refused` | The databases the migrations need can't be created, such as more than your plan allows, or a `database_region` that isn't offered. `error` gives the reason. Nothing is created. |
| `409` | | The preflight is stale, the idempotency key was reused with another body, or the project name is taken. |
| `413` | | The request body is larger than 1 MiB. |
| `422` | `import_source_not_importable` | Preflight's `readiness` is `blocked`: nothing in the commit can be deployed, or a function holds TypeScript with no entry the build compiles. `error` gives the blocking finding's message. |
| `422` | `import_repository_empty`, `import_branch_not_found`, `import_source_invalid` | As for preflight; so are `403`, `404` and `429`. |

## Follow the first deployment

Poll the run, or follow the deployment as a
[deployment run](git-deploy.md#check-deployment-runs):

```bash
curl "https://api.volcano.dev/imports/github/runs/$RUN_ID" \
  -H "Authorization: Bearer $VOLCANO_TOKEN"
```

`status` moves from `pending` through `running` to `succeeded` or `failed`.
A failed run has `error_code`: `import.deployment_skipped`, or the Git
deployment run's own code, such as `source_invalid`, `migration_failed` or
`deploy_failed`. Treat a code you don't know as a failure. With
`migration_failed`, the run also carries `migration_failure`, which names the
database and the file that failed, as for a
[push](git-deploy.md#apply-migrations-on-push).

## Migrations

Preflight reads migrations from `volcano/migrations`, or, when it holds no SQL
files, from the `<timestamp>_<name>.sql` files directly under
`supabase/migrations`, the ones the Supabase CLI applies. The files keep their
own names, and later pushes keep reading the same directory. Preflight checks
the files' names and layout without a database, and reports each problem as a
`github.migrations_invalid` warning.

With `deploy_migrations` on, the import:

1. Creates the databases the files need: `main` for files at the top level, or
   one per database directory, each a `volcano-db-xs` database on the default
   PostgreSQL version in `database_region`. A plan that can't hold them refuses
   the start with `import_database_refused`, and nothing is created.
2. Applies the files on the first deployment, as a
   [tracked migration run](../guides/migrations.md#what-a-run-does) on each
   database, before anything deploys. If a file fails, nothing deploys, and the
   import run fails with `migration_failed` and `migration_failure`.
3. Turns `apply_migrations` on, so each later push applies its new files.

To recover from a failed file, fix it and push to the production branch: the
next run applies only the files the database's history does not record.

SQL written for Supabase often runs unchanged: every Volcano database has
`auth.uid()`, `auth.role()` and the roles `anon`, `authenticated` and
`service_role`. A file that uses something only Supabase has, such as
`auth.users`, the `storage` schema or a Supabase extension, fails its
rehearsal, and the failure names the file and line.

With `deploy_migrations` off, the import creates no database and the first
deployment applies nothing. Create the database and
[apply them on a later push](git-deploy.md#apply-migrations-on-push), or
[record a baseline](../guides/migrations.md#adopt-an-existing-database-with-a-baseline)
if the database will already have this schema.

## Related

- [Deploy from GitHub](git-deploy.md) — what each push deploys after the import
- [Export your source to GitHub](export-to-git.md) — the opposite direction,
  from a Volcano project to a new repository
- [Environment variables](../functions/environment-variables.md) — managing the
  variables you set at import
