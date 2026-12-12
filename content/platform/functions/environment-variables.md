---
title: 'Environment Variables'
description: 'Share configuration across all functions and frontends in a project.'
---

Share configuration across all functions and frontends in a project.

## What are Variables?

Variables are key-value pairs injected into your deployed functions and frontend server runtimes as environment variables.

Project variables are also made available during cloud build/compile jobs so dependency installers and build commands can read configuration such as package registry URLs or tokens. Today there is no separate build-only variable store, and a few names are reserved by the build itself (see [Names reserved during builds](#names-reserved-during-builds)). For Next.js frontends, `NEXT_PUBLIC_*` variables are the exception: Next.js inlines them into the client bundle during the build, and Volcano excludes them from the server runtime environment.

For private npm registry access, prefer `NODE_AUTH_TOKEN` together with `NPM_CONFIG_REGISTRY` when needed. `NPM_TOKEN` is accepted, but npm does not use it by itself unless your project includes an `.npmrc` that maps it into an auth token entry.

**Use for:**

- API keys
- Database connections
- Service URLs
- Feature flags
- Any shared config

## Creating Variables

```bash
curl -X POST https://api.volcano.dev/projects/PROJECT_ID/variables \
  -H "Authorization: Bearer $PLATFORM_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"name":"API_KEY","value":"sk_live_12345"}'
```

### Variable name rules

- Must start with a letter or underscore
- Can contain only letters, digits, and underscores
- Maximum length: 256 characters

Volcano rejects these function runtime names on variable create, update, and
config apply (including dry run):

- `_HANDLER`, `_X_AMZN_TRACE_ID`, `AWS_DEFAULT_REGION`, `AWS_REGION`, `AWS_EXECUTION_ENV`
- `AWS_LAMBDA_FUNCTION_NAME`, `AWS_LAMBDA_FUNCTION_MEMORY_SIZE`, `AWS_LAMBDA_FUNCTION_VERSION`, `AWS_LAMBDA_INITIALIZATION_TYPE`
- `AWS_LAMBDA_LOG_GROUP_NAME`, `AWS_LAMBDA_LOG_STREAM_NAME`, `AWS_LAMBDA_RUNTIME_API`, `AWS_LAMBDA_MAX_CONCURRENCY`
- `AWS_ACCESS_KEY`, `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY`, `AWS_SESSION_TOKEN`
- `AWS_LAMBDA_METADATA_API`, `AWS_LAMBDA_METADATA_TOKEN`, `LAMBDA_TASK_ROOT`, `LAMBDA_RUNTIME_DIR`

The function runtime sets these itself, so a project variable could not
override them. Use another name.

`VOLCANO_PLATFORM_API_URL` is reserved too. Volcano sets it on every durable
function when it deploys the function or syncs its variables, and the function
uses it to [request approvals](durable-approvals.md), wait for
[messages](durable-messages.md), and get
[callback tokens](durable-callbacks.md). It counts toward the
function's 4096-byte environment limit, so a durable function's own variables
have a little less room than a standard function's.

### Names reserved during builds

The build that compiles your function or frontend uses environment variables of its
own to locate your source, select a runtime, and reach the registry it publishes to.
A project variable that collides with one of those names is dropped from the build
environment and the build log says so:

```text
warning: ignoring reserved build env var SOURCE_URL
```

The variable is still stored and still delivered to your deployed function and
frontend server runtimes; only the build does not see it. Function runtime names
listed above are rejected before storage.

| Reserved                     | Examples                                                                                                                                                                                              |
| ---------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Build inputs                 | `SOURCE_URL`, `SOURCE_BUCKET`, `SOURCE_KEY`, `SOURCE_VERSION`, `SOURCE_SHA256`, `OUTPUT_BUNDLE_URL`, `PROJECT_ID`, `FUNCTION_ID`, `FRONTEND_ID`, `DEPLOYMENT_ID`, `RUNTIME`, `HANDLER`, `TARGET_ARCH` |
| Interpreter and loader hooks | `PATH`, `HOME`, `SHELL`, `NODE_OPTIONS`, `NODE_PATH`, `NODE_ENV`, `PYTHONPATH`, `LD_PRELOAD`, `LD_LIBRARY_PATH`                                                                                       |
| Whole prefixes               | `AWS_`, `CODEBUILD_`, `GITHUB_`, `DOCKER_`, `VOLCANO_`, `NPM_CONFIG_`, `YARN_`, `PIP_`, `BUNDLE_`, `COREPACK_`                                                                                        |

Registry credentials are the exception. They match a reserved prefix but are passed
through so private registries keep working:

- Both function and frontend builds: `NODE_AUTH_TOKEN`, `NPM_TOKEN`,
  `NPM_CONFIG_REGISTRY`, `npm_config_registry`, `YARN_NPM_AUTH_TOKEN`,
  `YARN_NPM_REGISTRY_SERVER`.
- Function builds only: `PIP_INDEX_URL`, `PIP_EXTRA_INDEX_URL`, `PIP_TRUSTED_HOST`,
  `BUNDLE_GEMS__…`. Frontend builds are Node-only and reject these.

For frontend server runtimes, Volcano also owns the cache and revalidation wiring
(`CACHE_*`, `FRONTEND_REVALIDATION_*`, `MAX_REVALIDATE_CONCURRENCY`) and sets those
values itself, so a project variable of the same name does not take effect there
either. `NODE_ENV` is pinned to `production` on every frontend runtime, including
when you run the project locally: your framework picks its production builds from
it, and a frontend that renders with development builds fails on every
server-rendered page. Your own functions are unaffected — set `NODE_ENV` there if
you want it.

## Using in Functions and Frontends

```javascript
exports.handler = async (event) => {
  const apiKey = process.env.API_KEY;
  const dbUrl = process.env.DATABASE_URL;

  // Variables available as environment variables
};
```

## Scoping variables to a function

By default functions receive only project variables marked `shared: true`.
The compatibility value `variable_scope: all` means this shared list. Existing
variables are backfilled into the list. For legacy clients, creating a variable
without `shared` includes it in the list; send `shared: false` to create a
non-shared variable. Updates that omit `shared` preserve membership.

Replace the shared list in `volcano-config.yaml` using existing names only:

```yaml
version: 1
shared_variables:
  - LOG_LEVEL
```

This changes no variable values and deletes no variables. Omit the field to
keep the list, or use `shared_variables: []` to clear it. Config export includes
these names and omits variable values.

A declared `shared_variables` list is the complete membership, so it decides for
every variable in the same apply. A per-variable `shared` on a `variables` entry
does not override it; that field applies only when the manifest omits
`shared_variables`.

Re-applying the same list retries function environment reconciliation without
rewriting variable values or membership. This also retries a previous failure
to start reconciliation.

Dashboard clients can replace the list with `PUT /projects/{id}/shared-variables`:

```json
{ "shared_variables": ["LOG_LEVEL"] }
```

The operation returns `204` after saving membership and starting synchronization.
When a [promoted preview](previews.md#while-a-preview-serves) serves a function
the change would reach, that function keeps the variables the preview was built
with: the operation still saves membership and synchronizes every other
function, and returns `200` with a `skipped_functions` list naming each skipped
function's `id` and `name`, a `code` (`function_served_by_candidate`; accept
codes not listed here) and a `message`:

```json
{
  "skipped_functions": [
    {
      "id": "8f8c1d1e-4a3b-4c55-9e7a-2f4b8a7c6d10",
      "name": "api",
      "code": "function_served_by_candidate",
      "message": "a promoted preview serves this function and keeps the variables it was built with; ..."
    }
  ]
}
```

Request bodies larger than 4 MiB, or whose JSON has too many objects, arrays
or values, return `413` before decoding.
Unknown names or an oversized final function environment return `400` before
any membership, sync, or deployment changes. The final list is validated as a
whole, so it can shrink an oversized legacy list in one request.

The variable API also accepts optional `shared` on create and update requests
and returns it on reads.
Scoped functions still receive their declared and detected project variables,
regardless of shared membership. Shared membership controls function environments;
frontends continue to receive project variables under the frontend rules above.

Each function environment is capped at **4096 bytes**, measured as the UTF-8
length of its variables encoded as a compact JSON object, such as
`{"API_URL":"https://example.com","DEBUG":"1"}`. Quotes, colons, and commas
count, so each variable adds about 6 bytes beyond its name and value. Characters
JSON escapes, such as `"` and `\`, count twice, which makes a value holding JSON
larger than its length suggests. Variable writes and membership changes validate
affected function environments before saving anything. A rejected change leaves
values, membership, and deployments unchanged.

A frontend's server runtime environment has the same 4096-byte cap. It counts
the frontend's selected variables other than `NEXT_PUBLIC_*`, plus about 900
bytes of values Volcano sets for the runtime. See
[Environment size](../frontends/deploy.md#environment-size).

Declare the scope in `volcano-config.yaml`:

```yaml
version: 1
functions:
  - name: checkout
    variable_scope: scoped
    variables:
      - STRIPE_WEBHOOK_SECRET
```

Then deploy it with `volcano cloud config deploy`, or push it if the project uses
[GitHub auto-deploy](../projects/git-deploy.md).

Scoping works the same way for [durable functions](durable-functions.md), which
read variables from their environment like any other function.

A scoped function receives two sets of variables, and they are not equally
binding:

- **Declared** — the names you list in `variables`. These are required. A
  declared name the project does not define is a `400`; you asked for it, so
  Volcano tells you it is not there.
- **Detected** — the names Volcano finds in the source you deploy. These are
  optional. A detected name the project defines is included; one it does not is
  ignored, because a direct reference is often to something optional
  (`process.env.DEBUG`, `process.env.NODE_ENV`) and code written to run without
  it should still deploy.

  Volcano reads direct references only:

  | Runtime | Detected forms                            |
  | ------- | ----------------------------------------- |
  | Node.js | `process.env.NAME`, `process.env["NAME"]` |
  | Python  | `os.environ["NAME"]`, `os.getenv("NAME")` |
  | Ruby    | `ENV["NAME"]`, `ENV.fetch("NAME")`        |

  Detection re-runs on every deploy and reads the whole source you uploaded, so
  adding a `process.env.NEW_KEY` to your code is enough — no manifest change
  needed. It reads code only: a name in a comment or inside an unrelated string
  is not a reference and does not select a variable. Code interpolated into a
  string still counts, so `${process.env.KEY}`, `#{ENV['KEY']}` and
  `f"{os.getenv('KEY')}"` are detected. Dependency trees
  (`node_modules`, `vendor`, `.venv`) are skipped, so declare a variable your
  function only reads from inside a dependency.

Detected names are remembered even when the project does not define them yet, so
creating the variable later redeploys the function with it. Declare a name in
`variables` when the function must not deploy without it.

Volcano cannot see a variable read through a computed name:

```javascript
// Detected: the name is a literal in code.
const secret = process.env.STRIPE_WEBHOOK_SECRET;

// Not detected: declare STRIPE_WEBHOOK_SECRET in `variables`.
const key = `STRIPE_${suffix}`;
const secret = process.env[key];

// Not detected: neither of these is a read.
// process.env.OLD_KEY
const help = 'set process.env.OLD_KEY before running';
```

Two problems are rejected with `400` before anything deploys, so a bad scope
never reaches a running function:

- The function declares a variable the project does not define.
- The resulting environment is larger than 4096 bytes.

Scoping also narrows propagation: creating, updating, or deleting a variable
redeploys only the functions that select it, instead of every function in the
project. Changing a function's own scope redeploys its environment too, so
switching from `all` to `scoped` removes the variables it no longer selects from
the running function.

If a source deploy fails, Volcano restores the function's previous scope. A
later variable write still builds the environment that the running code reads.

Set `variable_scope: all` to go back to receiving everything.

## List Variables

```bash
curl https://api.volcano.dev/projects/PROJECT_ID/variables \
  -H "Authorization: Bearer $PLATFORM_TOKEN"
```

List responses include the latest project variable propagation status. During
propagation, variables report `status: "provisioning"` and include
`current_sync_id` plus `provisioning_started_at`; after propagation completes the
status becomes `active` or `failed`.

## Get a Variable

```bash
curl https://api.volcano.dev/projects/PROJECT_ID/variables/API_KEY \
  -H "Authorization: Bearer $PLATFORM_TOKEN"
```

**Response:**

```json
{
  "id": "uuid",
  "name": "API_KEY",
  "value": "sk_live_12345",
  "status": "active",
  "current_sync_id": "uuid",
  "created_at": "2024-01-01T00:00:00Z"
}
```

**Note:** Values are always visible (not masked). Don't store secrets you can't regenerate.

## Update a Variable

```bash
curl -X PUT https://api.volcano.dev/projects/PROJECT_ID/variables/API_KEY \
  -H "Authorization: Bearer $PLATFORM_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"value":"sk_live_67890"}'
```

Functions and frontend server runtimes pick up new values after variable propagation completes (no restart needed). A changed `NEXT_PUBLIC_*` value is included in the next frontend build and therefore requires a redeploy.

## Delete a Variable

```bash
curl -X DELETE https://api.volcano.dev/projects/PROJECT_ID/variables/API_KEY \
  -H "Authorization: Bearer $PLATFORM_TOKEN"
```

## When a Stored Value Can't Be Read

Volcano stores every variable value encrypted. If a stored value can no longer
be decrypted, requests that need it return `409` with the code
`variable_value_unreadable` and the variable's name, never its value:

```json
{
  "error": "the stored value of variable \"API_KEY\" cannot be read; set the variable again or delete it",
  "code": "variable_value_unreadable"
}
```

That includes reading the variable or the list, and creating, updating, or
deleting any other variable in the project, since each of these deploys the
project's environment and would otherwise drop the variable silently. Changes to
`shared_variables` lists return the same error.

To repair it, [set the variable again](#update-a-variable) or
[delete it](#delete-a-variable). Neither needs the old value, and both deploy
the change. If either returns `500`, send the same request again. The project's
other requests then work again.

## Common Variables

```bash
# API Keys
API_KEY=sk_live_...
THIRD_PARTY_KEY=key_test_...

# Service URLs
API_BASE_URL=https://api.example.com
WEBHOOK_URL=https://hooks.example.com

# Database
DATABASE_URL=postgresql://...  # Set this yourself from GET /databases/{id}

# Feature Flags
FEATURE_NEW_UI=true
MAINTENANCE_MODE=false
```

## Security

**Variables are visible** to anyone with project access.

Private registry credentials such as `NODE_AUTH_TOKEN`, `NPM_TOKEN`, `PIP_INDEX_URL`, `PIP_EXTRA_INDEX_URL`, or Bundler `BUNDLE_GEMS__...` values can be used during dependency installation, but they are also runtime variables. Only use credentials that are scoped narrowly and can be rotated.

Don't store:

- Passwords you can't rotate
- Extremely sensitive data

Do store:

- API keys (rotatable)
- Service URLs
- Configuration
- Feature flags

For maximum security, fetch secrets from a dedicated secrets manager inside your functions.

## See Also

- [Creating Functions](creating-functions.md)
- [Project configuration](../projects/configuration.md) - declare function variable scope
- [Databases](../databases/creating-databases.md) - set DATABASE_URL as a project variable
