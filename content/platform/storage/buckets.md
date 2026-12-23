---
title: 'Storage Buckets'
description: 'Buckets are containers for organizing files in Volcano Storage. Each project can have multiple buckets with different configurations and access policies.'
---

Buckets are containers for organizing files in Volcano Storage. Each project can have multiple buckets with different configurations and access policies.

## Bucket properties

| Property             | Type      | Description                                   |
| -------------------- | --------- | --------------------------------------------- |
| `id`                 | UUID      | Unique identifier                             |
| `name`               | string    | Bucket name (unique per project)              |
| `project_id`         | UUID      | Parent project                                |
| `file_size_limit`    | integer   | Maximum file size in bytes (omitted if unset) |
| `allowed_mime_types` | string[]  | Allowed MIME types (omitted if unrestricted)  |
| `created_at`         | timestamp | Creation time                                 |
| `updated_at`         | timestamp | Last modification time                        |

> **Note:** Public access is controlled at the individual file level using `is_public`, not at the bucket level. See [Policies](./policies.md) for controlling access.

## Managing buckets with the CLI

### Cloud

```bash
volcano cloud storage buckets create user-uploads
volcano cloud storage buckets list
volcano cloud storage buckets get user-uploads
volcano cloud storage buckets update user-uploads --file-size-limit 20971520
volcano cloud storage buckets update user-uploads --allowed-mime 'image/*'
volcano cloud storage buckets update user-uploads --clear-allowed-mimes
volcano cloud storage buckets delete user-uploads
```

### Local mode

Without `cloud`, the same commands act on local development (`volcano start`):

```bash
volcano storage buckets create user-uploads
volcano storage buckets list
volcano storage buckets get user-uploads
volcano storage buckets update user-uploads --file-size-limit 20971520
volcano storage buckets update user-uploads --allowed-mime 'image/*'
volcano storage buckets update user-uploads --clear-allowed-mimes
volcano storage buckets delete user-uploads
```

### Declarative bucket and policy config

```bash
volcano cloud config deploy
volcano cloud config deploy -f volcano-config.yaml
volcano config deploy                         # local development
volcano config deploy -f volcano-config.yaml  # local development
```

`volcano cloud config deploy` applies the full project configuration manifest — see
the [project configuration manifest reference](../projects/configuration.md)
for the complete schema. The storage-related sections look like this:

```yaml
version: 1
buckets:
  - name: user-files
    file_size_limit: 10485760
    allowed_mime_types:
      - image/*
      - application/pdf
    policies:
      - name: auth-insert
        operation: INSERT
        definition: auth.uid() IS NOT NULL
      - name: owner-select
        operation: SELECT
        definition: auth.uid() = owner_id
      - name: owner-update
        operation: UPDATE
        definition: auth.uid() = owner_id
      - name: owner-delete
        operation: DELETE
        definition: auth.uid() = owner_id
```

If `-f` is omitted, the CLI auto-discovers in this order:

- `volcano/volcano-config.yaml`
- `./volcano-config.yaml`

Sync behavior:

- Buckets are never created or deleted by the manifest. Create them first
  (`volcano cloud storage buckets create`); a manifest entry for a bucket that does
  not exist is skipped with a warning.
- Existing bucket settings are updated for the fields you provide; omitted
  fields keep their current values.
- When a bucket entry declares `policies`, the list is fully synchronized by
  name: policies in YAML are created or updated (a changed definition is
  replaced atomically, with no authorization gap), and existing policies not
  present in YAML are deleted. An explicit `policies: []` deletes all
  policies.
- Omitting the `policies` key leaves the bucket's policies untouched.

Example: authenticated users can read/write only their own files:

```yaml
version: 1
buckets:
  - name: private-docs
    policies:
      - name: auth-insert
        operation: INSERT
        definition: auth.uid() IS NOT NULL
      - name: owner-select
        operation: SELECT
        definition: auth.uid() = owner_id
      - name: owner-update
        operation: UPDATE
        definition: auth.uid() = owner_id
      - name: owner-delete
        operation: DELETE
        definition: auth.uid() = owner_id
```

Example: any authenticated user can download files in a shared bucket:

```yaml
version: 1
buckets:
  - name: shared-files
    policies:
      - name: auth-insert
        operation: INSERT
        definition: auth.uid() IS NOT NULL
      - name: auth-select
        operation: SELECT
        definition: auth.uid() IS NOT NULL
      - name: auth-delete-owner
        operation: DELETE
        definition: auth.uid() = owner_id
```

Apply with:

```bash
volcano cloud config deploy
volcano config deploy          # local development
```

## Creating buckets

Use the project management API at `api.volcano.dev` for bucket and policy requests.
Set `PROJECT_ID` to the project ID and `PLATFORM_TOKEN` to a platform user token or project access token authorized for the operation.
A storage service key can't authorize these requests.

Create a bucket named `user-uploads` with the following request.

```bash
curl -X POST "https://api.volcano.dev/projects/$PROJECT_ID/storage/buckets" \
  -H "Authorization: Bearer $PLATFORM_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{
    "name": "user-uploads"
  }'
```

Response:

```json
{
  "id": "44444444-2222-4222-8222-222222222222",
  "name": "user-uploads",
  "project_id": "11111111-1111-4111-8111-111111111111",
  "created_at": "2024-01-15T10:30:00Z",
  "updated_at": "2024-01-15T10:30:00Z"
}
```

### Bucket naming rules

- 1-64 characters
- ASCII letters, numbers, hyphens, and underscores only
- Must be unique within the project

Valid names:

- `avatars`
- `user-uploads`
- `public_assets`
- `files-2024`

Invalid names:

- `My Bucket` (spaces)
- `bucket.name` (periods not allowed)

## Access control

Buckets use **policies** to control access. All buckets are private by default - you must create policies to allow access.

### Private files (default)

Files are private by default. Use policies to control who can access them:

```bash
# Create bucket
curl -X POST "https://api.volcano.dev/projects/$PROJECT_ID/storage/buckets" \
  -H "Authorization: Bearer $PLATFORM_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"name": "user-files"}'

# Add owner-only read policy
curl -X POST "https://api.volcano.dev/projects/$PROJECT_ID/storage/buckets/user-files/policies" \
  -H "Authorization: Bearer $PLATFORM_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{
    "name": "owner-read",
    "operation": "SELECT",
    "definition": "auth.uid() = owner_id"
  }'
```

### Public files

To share files publicly (without authentication), mark individual files as public:

```javascript
// Make a specific file public
await volcano.storage.from('assets').updateVisibility('logo.png', true);

// The file now has a public_url for sharing
console.log(file.public_url);
// https://api.yourapp.com/public/{projectId}/assets/logo.png
```

Public and private files can coexist in the same bucket. Only the file owner
(or a service key) can change file visibility. If the bucket defines `UPDATE`
policies, the owner must also satisfy one of them.

## File size limits

Restrict maximum file size per bucket:

```bash
curl -X POST "https://api.volcano.dev/projects/$PROJECT_ID/storage/buckets" \
  -H "Authorization: Bearer $PLATFORM_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{
    "name": "thumbnails",
    "file_size_limit": 1048576
  }'
```

The limit is in bytes:

| Size   | Bytes      |
| ------ | ---------- |
| 1 KB   | 1024       |
| 1 MB   | 1048576    |
| 10 MB  | 10485760   |
| 100 MB | 104857600  |
| 1 GB   | 1073741824 |

Uploads exceeding the limit receive a `400 Bad Request` response:

```json
{
  "error": "file size exceeds bucket limit of 1048576 bytes"
}
```

## MIME type restrictions

Restrict allowed file types:

```bash
curl -X POST "https://api.volcano.dev/projects/$PROJECT_ID/storage/buckets" \
  -H "Authorization: Bearer $PLATFORM_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{
    "name": "images",
    "allowed_mime_types": ["image/jpeg", "image/png", "image/gif", "image/webp"]
  }'
```

Common MIME types:

| Type       | MIME               |
| ---------- | ------------------ |
| JPEG image | `image/jpeg`       |
| PNG image  | `image/png`        |
| GIF        | `image/gif`        |
| WebP       | `image/webp`       |
| PDF        | `application/pdf`  |
| JSON       | `application/json` |
| Plain text | `text/plain`       |
| CSV        | `text/csv`         |
| ZIP        | `application/zip`  |
| MP4 video  | `video/mp4`        |
| MP3 audio  | `audio/mpeg`       |

Uploads with disallowed MIME types receive a `400 Bad Request`:

```json
{
  "error": "MIME type application/pdf is not allowed"
}
```

## Updating buckets

Set `BUCKET_NAME` to the name of the bucket you want to update, such as `user-uploads`.

```bash
curl -X PATCH "https://api.volcano.dev/projects/$PROJECT_ID/storage/buckets/$BUCKET_NAME" \
  -H "Authorization: Bearer $PLATFORM_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{
    "file_size_limit": 5242880,
    "allowed_mime_types": ["image/jpeg", "image/png"]
  }'
```

## Listing buckets

Without query parameters, the API returns all buckets in a project as an array.

```bash
curl "https://api.volcano.dev/projects/$PROJECT_ID/storage/buckets" \
  -H "Authorization: Bearer $PLATFORM_TOKEN"
```

Response:

```json
[
  {
    "id": "22222222-2222-4222-8222-222222222222",
    "name": "avatars",
    "project_id": "11111111-1111-4111-8111-111111111111",
    "file_size_limit": 2097152,
    "allowed_mime_types": ["image/jpeg", "image/png"],
    "created_at": "2024-01-15T10:30:00Z",
    "updated_at": "2024-01-15T10:30:00Z"
  },
  {
    "id": "33333333-2222-4222-8222-222222222222",
    "name": "documents",
    "project_id": "11111111-1111-4111-8111-111111111111",
    "created_at": "2024-01-15T11:00:00Z",
    "updated_at": "2024-01-15T11:00:00Z"
  }
]
```

## Getting bucket details

Get a bucket by name.

```bash
curl "https://api.volcano.dev/projects/$PROJECT_ID/storage/buckets/$BUCKET_NAME" \
  -H "Authorization: Bearer $PLATFORM_TOKEN"
```

## Deleting buckets

Bucket deletion is a project management operation on `api.volcano.dev`.
Set `PROJECT_ID` to the project ID, `BUCKET_NAME` to the bucket name, and `PLATFORM_TOKEN` to a platform user token or project access token authorized to delete the bucket.
A storage service key can't authorize this request.

```bash
curl -X DELETE "https://api.volcano.dev/projects/$PROJECT_ID/storage/buckets/$BUCKET_NAME" \
  -H "Authorization: Bearer $PLATFORM_TOKEN"
```

> Warning: Deleting a bucket removes its contents from your project. You can't undo this action.

If Volcano is still saving a copy of a [blocked file](overview.md#blocked-files), deletion can return HTTP `409` with `storage object temporarily unavailable`.
Retry later if you still want to delete the bucket.
A reserved path alone doesn't prevent deletion.

## Example configurations

### Avatar bucket

Small images only:

```bash
curl -X POST "https://api.volcano.dev/projects/$PROJECT_ID/storage/buckets" \
  -H "Authorization: Bearer $PLATFORM_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{
    "name": "avatars",
    "file_size_limit": 2097152,
    "allowed_mime_types": ["image/jpeg", "image/png", "image/webp"]
  }'
```

### Document storage

PDFs and office documents, larger size:

```bash
curl -X POST "https://api.volcano.dev/projects/$PROJECT_ID/storage/buckets" \
  -H "Authorization: Bearer $PLATFORM_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{
    "name": "documents",
    "file_size_limit": 52428800,
    "allowed_mime_types": [
      "application/pdf",
      "application/msword",
      "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
      "application/vnd.ms-excel",
      "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
    ]
  }'
```

### Public website assets

No restrictions, public access:

```bash
curl -X POST "https://api.volcano.dev/projects/$PROJECT_ID/storage/buckets" \
  -H "Authorization: Bearer $PLATFORM_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"name": "public-assets"}'

# Add policy allowing all authenticated users to read
curl -X POST "https://api.volcano.dev/projects/$PROJECT_ID/storage/buckets/public-assets/policies" \
  -H "Authorization: Bearer $PLATFORM_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{
    "name": "auth-read",
    "operation": "SELECT",
    "definition": "auth.uid() IS NOT NULL"
  }'

# For truly public access, mark individual files as public
# They will then be accessible at /public/{projectId}/public-assets/{path}
```

### Temporary uploads

User uploads that will be processed:

```bash
curl -X POST "https://api.volcano.dev/projects/$PROJECT_ID/storage/buckets" \
  -H "Authorization: Bearer $PLATFORM_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{
    "name": "temp-uploads",
    "file_size_limit": 104857600
  }'

# Users can upload
curl -X POST "https://api.volcano.dev/projects/$PROJECT_ID/storage/buckets/temp-uploads/policies" \
  -H "Authorization: Bearer $PLATFORM_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{
    "name": "auth-insert",
    "operation": "INSERT",
    "definition": "auth.uid() IS NOT NULL"
  }'

# Users can read their own uploads
curl -X POST "https://api.volcano.dev/projects/$PROJECT_ID/storage/buckets/temp-uploads/policies" \
  -H "Authorization: Bearer $PLATFORM_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{
    "name": "owner-select",
    "operation": "SELECT",
    "definition": "auth.uid() = owner_id"
  }'
```

## Best practices

1. **Use descriptive names** - Choose bucket names that reflect their purpose
2. **Set appropriate limits** - Configure file size and MIME type restrictions
3. **Private by default** - Only mark files as public when they need to be shared without authentication
4. **Separate concerns** - Use different buckets for different file types
5. **Apply policies** - Always configure access policies for security

## Related

- [Storage Overview](overview.md)
- [Storage Policies](policies.md)
- [JavaScript SDK](javascript-sdk.md)
