---
title: 'Storage API Reference'
description: 'REST API endpoints for Volcano Storage operations.'
---

REST API endpoints for Volcano Storage operations.
For language-native uploads and resumable sessions, see the [JavaScript](/sdk/js/storage), [Python](/sdk/python/storage), and [Ruby](/sdk/ruby/storage) guides.

## Authentication

File operations accept three types of authentication:

| Type        | Header                                 | Access                               |
| ----------- | -------------------------------------- | ------------------------------------ |
| User token  | `Authorization: Bearer <access_token>` | Subject to RLS policies              |
| Anon key    | `Authorization: Bearer <anon_key>`     | Subject to RLS policies (role: anon) |
| Service key | `Authorization: Bearer <service_key>`  | Bypasses all policies                |

## Bucket management

Send these requests to `https://api.volcano.dev` with a platform user token or project access token authorized for the operation.
A storage service key cannot manage buckets.

### Create bucket

Creates a new storage bucket.

```http
POST /projects/{project_id}/storage/buckets
Authorization: Bearer <platform_token>
Content-Type: application/json
```

**Request body:**

```json
{
  "name": "user-uploads",
  "file_size_limit": 10485760,
  "allowed_mime_types": ["image/jpeg", "image/png"]
}
```

| Field                | Type     | Required | Description                                                     |
| -------------------- | -------- | -------- | --------------------------------------------------------------- |
| `name`               | string   | Yes      | Bucket name (1-64 chars, alphanumeric with hyphens/underscores) |
| `file_size_limit`    | integer  | No       | Max file size in bytes (null = unlimited)                       |
| `allowed_mime_types` | string[] | No       | Allowed MIME types (empty = all)                                |

**Response: 201 Created**

```json
{
  "id": "44444444-2222-4222-8222-222222222222",
  "name": "user-uploads",
  "project_id": "11111111-1111-4111-8111-111111111111",
  "file_size_limit": 10485760,
  "allowed_mime_types": ["image/jpeg", "image/png"],
  "created_at": "2024-01-15T10:30:00Z",
  "updated_at": "2024-01-15T10:30:00Z"
}
```

### List buckets

Without query parameters, the response is an array of buckets.
For cursor pagination, append `?limit=20` to the URL. The response contains the array of buckets in `data`.
While `has_more` is `true`, pass the response's `next_cursor` as the `cursor` query parameter to fetch the next page.

```http
GET /projects/{project_id}/storage/buckets
Authorization: Bearer <platform_token>
```

**Response: 200 OK**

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
  }
]
```

### Get bucket

```http
GET /projects/{project_id}/storage/buckets/{bucket_name}
Authorization: Bearer <platform_token>
```

**Response: 200 OK**

```json
{
  "id": "22222222-2222-4222-8222-222222222222",
  "name": "avatars",
  "project_id": "11111111-1111-4111-8111-111111111111",
  "file_size_limit": 2097152,
  "allowed_mime_types": ["image/jpeg", "image/png"],
  "created_at": "2024-01-15T10:30:00Z",
  "updated_at": "2024-01-15T10:30:00Z"
}
```

### Update bucket

```http
PATCH /projects/{project_id}/storage/buckets/{bucket_name}
Authorization: Bearer <platform_token>
Content-Type: application/json
```

**Request body:**

```json
{
  "file_size_limit": 5242880,
  "allowed_mime_types": ["image/jpeg", "image/png", "image/webp"]
}
```

**Response: 200 OK**

Returns the updated bucket object.

### Delete bucket

Deletes a bucket and all its contents.

```http
DELETE /projects/{project_id}/storage/buckets/{bucket_name}
Authorization: Bearer <platform_token>
```

**Response: 200 OK**

```json
{
  "message": "bucket deleted"
}
```

| Status | Description |
| --- | --- |
| 409 | `storage object temporarily unavailable` — retry deletion after Volcano finishes preserving [blocked files](../storage/overview.md#blocked-files). |

## Policy management

Use a platform user token or project access token authorized for the project.

### Create policy

```http
POST /projects/{project_id}/storage/buckets/{bucket_name}/policies
Authorization: Bearer <platform_token>
Content-Type: application/json
```

**Request body:**

```json
{
  "name": "owner-access",
  "operation": "SELECT",
  "definition": "auth.uid() = owner_id"
}
```

| Field        | Type   | Required | Description                               |
| ------------ | ------ | -------- | ----------------------------------------- |
| `name`       | string | Yes      | Policy name (unique per bucket)           |
| `operation`  | string | Yes      | `SELECT`, `INSERT`, `UPDATE`, or `DELETE` |
| `definition` | string | Yes      | Policy expression                         |

**Response: 201 Created**

```json
{
  "id": "8f053387-7877-4cc0-917c-088507996651",
  "bucket_id": "c8368d98-1cad-41c6-a3b3-a68bb360d789",
  "name": "owner-access",
  "operation": "SELECT",
  "definition": "auth.uid() = owner_id",
  "created_at": "2024-01-15T10:30:00Z",
  "updated_at": "2024-01-15T10:30:00Z"
}
```

### List policies

```http
GET /projects/{project_id}/storage/buckets/{bucket_name}/policies
Authorization: Bearer <platform_token>
```

**Response: 200 OK**

```json
[
  {
    "id": "8f053387-7877-4cc0-917c-088507996651",
    "bucket_id": "c8368d98-1cad-41c6-a3b3-a68bb360d789",
    "name": "owner-access",
    "operation": "SELECT",
    "definition": "auth.uid() = owner_id",
    "created_at": "2024-01-15T10:30:00Z",
    "updated_at": "2024-01-15T10:30:00Z"
  }
]
```

### Delete policy

```http
DELETE /projects/{project_id}/storage/buckets/{bucket_name}/policies/{policy_id}
Authorization: Bearer <platform_token>
```

**Response: 200 OK**

```json
{
  "message": "policy deleted"
}
```

A malformed or unknown policy ID, or a policy outside the bucket, returns `404`
with `{"error":"policy not found"}`.

## Object operations

### Upload file

Upload a file to storage.

```http
POST /storage/{bucket_name}/{path}
Authorization: Bearer <token>
Content-Type: multipart/form-data
```

**Request body:**

Multipart form with a `file` field containing the file data.

```bash
curl -X POST "https://api.yourapp.com/storage/avatars/user/profile.jpg" \
  -H "Authorization: Bearer $ACCESS_TOKEN" \
  -F "file=@/path/to/image.jpg"
```

**Response: 201 Created**

```json
{
  "id": "obj-123",
  "bucket_id": "bucket-abc",
  "name": "user/profile.jpg",
  "owner_id": "user-xyz",
  "size": 102400,
  "mime_type": "image/jpeg",
  "etag": "\"abc123\"",
  "created_at": "2024-01-15T10:30:00Z",
  "updated_at": "2024-01-15T10:30:00Z"
}
```

**Metadata limits:**

Files can include custom metadata (key-value pairs) with the following limits:

- Maximum 50 keys per file
- Maximum 10KB total serialized size
- Exceeding limits returns `400 Bad Request`

**Error responses:**

| Status | Description                                                                |
| ------ | -------------------------------------------------------------------------- |
| 400    | Invalid MIME type, invalid path, or metadata exceeds limits                |
| 401    | Not authenticated                                                          |
| 403    | Access denied by policy                                                    |
| 404    | Bucket not found                                                           |
| 409    | `storage path permanently reserved; choose another path` — choose a different destination. See [blocked files](../storage/overview.md#blocked-files). |
| 413    | File size exceeds bucket limit, plan-based limit, or project storage quota |

### Download file

Download a file from storage.

```http
GET /storage/{bucket_name}/{path}
Authorization: Bearer <token>
```

**Response: 200 OK**

Binary file content with appropriate `Content-Type` header.

**Headers:**

| Header           | Description                       |
| ---------------- | --------------------------------- |
| `Content-Type`   | MIME type of the file             |
| `Content-Length` | File size in bytes                |
| `ETag`           | File ETag for caching             |
| `Accept-Ranges`  | `bytes` (supports range requests) |

**Range requests:**

```http
GET /storage/{bucket_name}/{path}
Authorization: Bearer <token>
Range: bytes=0-1023
```

Returns `206 Partial Content` with `Content-Range` header.

**Range header format:**

- Valid format: `bytes=start-end` or `bytes=start-`
- Examples: `bytes=0-1023`, `bytes=1000-`, `bytes=500-1500`
- Invalid formats return `400 Bad Request`
- A range starting at or beyond the end of the file returns `416 Range Not Satisfiable`
  with `{"error":"requested range not satisfiable"}`. `Content-Range: bytes */size`
  reports the current file size when available.

### Delete file

```http
DELETE /storage/{bucket_name}/{path}
Authorization: Bearer <token>
```

**Response: 200 OK**

```json
{
  "message": "object deleted"
}
```

If deleting a file returns HTTP `409`, check the error message before retrying.
The following errors can occur for [blocked files](../storage/overview.md#blocked-files).

| Error | What to do |
| --- | --- |
| `storage path permanently reserved; choose another path` | Stop retrying. You can't delete the blocked version. |
| `storage object temporarily unavailable` | Check the file list again later. Retry only if the file is still listed and you still want to delete it. |

### List files

List files in a bucket.

```http
GET /storage/{bucket_name}
Authorization: Bearer <token>
```

**Query parameters:**

| Parameter | Type    | Description                          |
| --------- | ------- | ------------------------------------ |
| `prefix`  | string  | Filter by path prefix                |
| `limit`   | integer | Max results (default: 50, max: 1000) |
| `cursor`  | string  | Pagination cursor                    |

**Example:**

```http
GET /storage/documents?prefix=reports/&limit=50
Authorization: Bearer <token>
```

**Response: 200 OK**

```json
{
  "objects": [
    {
      "id": "obj-123",
      "bucket_id": "bucket-abc",
      "name": "reports/q1-2024.pdf",
      "owner_id": "user-xyz",
      "size": 524288,
      "mime_type": "application/pdf",
      "created_at": "2024-01-15T10:30:00Z",
      "updated_at": "2024-01-15T10:30:00Z"
    }
  ],
  "next_cursor": "cursor-abc123"
}
```

### Move file

Move or rename a file within a bucket.

```http
POST /storage/{bucket_name}/move
Authorization: Bearer <token>
Content-Type: application/json
```

**Request body:**

```json
{
  "from": "drafts/report.docx",
  "to": "published/report.docx"
}
```

**Response: 200 OK**

Returns the updated object.

**Policies required:**

- DELETE on source path
- INSERT on destination path

| Status | Description |
| --- | --- |
| 409    | `storage path permanently reserved; choose another path` — choose a different destination. See [blocked files](../storage/overview.md#blocked-files). |

### Copy file

Create a copy of a file.

```http
POST /storage/{bucket_name}/copy
Authorization: Bearer <token>
Content-Type: application/json
```

**Request body:**

```json
{
  "from": "templates/invoice.pdf",
  "to": "invoices/2024-001.pdf"
}
```

**Response: 201 Created**

Returns the new object.

**Policies required:**

- SELECT on source path
- INSERT on destination path

| Status | Description |
| --- | --- |
| 409    | `storage path permanently reserved; choose another path` — choose a different destination. See [blocked files](../storage/overview.md#blocked-files). |

### Update file visibility

Change whether a file is public or private. Only the file owner or a service key can change visibility.

```http
PATCH /storage/{bucket_name}/{path}/visibility
Authorization: Bearer <token>
Content-Type: application/json
```

**Request body:**

```json
{
  "is_public": true
}
```

**Response: 200 OK**

```json
{
  "id": "obj-123",
  "bucket_id": "bucket-abc",
  "name": "document.pdf",
  "owner_id": "user-xyz",
  "is_public": true,
  "size": 102400,
  "mime_type": "application/pdf",
  "created_at": "2024-01-15T10:30:00Z",
  "updated_at": "2024-01-15T12:00:00Z"
}
```

**Error responses:**

| Status | Description        |
| ------ | ------------------ |
| 403    | Not the file owner |
| 404    | File not found     |
| 409    | `storage path permanently reserved; choose another path` — you can't change the visibility of [blocked files](../storage/overview.md#blocked-files). |

**Notes:**

- Files are **private by default** when uploaded
- Public files can be downloaded with just an anon key (no user authentication)
- Private files require authentication and must pass policy checks
- All downloads (public and private) go through the Volcano API - there is no direct access to the underlying store

## Error responses

All endpoints return errors in this format:

```json
{
  "error": "Error message describing the issue"
}
```

### Common error codes

| Status | Description                                |
| ------ | ------------------------------------------ |
| 400    | Bad request (invalid input)                |
| 401    | Unauthorized (missing or invalid token)    |
| 403    | Forbidden (policy denied access)           |
| 404    | Not found (bucket or object doesn't exist) |
| 409    | Reserved path or temporary conflict during preservation. See [blocked files](../storage/overview.md#blocked-files). |
| 413    | Payload too large (storage limit exceeded) |
| 500    | Internal server error                      |

### Administrative internal failures

Bucket and policy administration returns a fixed operation message for internal failures, such as `failed to create bucket`, `failed to update bucket`, or `failed to delete policy`. Statistics and policy-list failures return `failed to get storage stats` and `failed to list policies`. These HTTP 500 responses omit internal diagnostics. Include the response's `X-Request-Id` when reporting a failure.

Validation, quota, conflict, and not-found errors keep their specific messages.

### Policy errors

```json
{
  "error": "access denied by storage policy"
}
```

This occurs when:

- No policies exist for the operation
- No policy's conditions are met

### Limit errors

```json
{
  "error": "file size exceeds bucket limit of 5242880 bytes"
}
```

```json
{
  "error": "file size exceeds plan limit of 100 MB"
}
```

```json
{
  "error": "storage limit exceeded (used: 450.00 MB, limit: 512 MB)"
}
```

### Path validation errors

```json
{
  "error": "invalid or missing object path"
}
```

Paths cannot contain:

- `..` (path traversal)
- Null bytes
- Absolute paths (starting with `/`)
- Control characters

## Resumable uploads

For large files, use the resumable upload feature via the unified endpoint. This allows:

- Uploading files in parts (chunks)
- Resuming interrupted uploads
- Better handling of network issues
- Memory-efficient uploads for very large files

**Note:** Both simple and resumable uploads use the same base endpoint (`POST /storage/{bucket}/{path}`). The upload type is determined by the `Content-Type` header.

Creating a session, uploading a part, or completing the upload can return HTTP `409` with `storage path permanently reserved; choose another path` if the path is [permanently reserved](../storage/overview.md#blocked-files).
Start a new upload at a different path.

### Create upload session

Initiates a new resumable upload session by sending JSON to the upload endpoint.

```http
POST /storage/{bucket_name}/{path}
Authorization: Bearer <token>
Content-Type: application/json
```

**Request body:**

```json
{
  "content_type": "video/mp4",
  "total_size": 5368709120,
  "part_size": 26214400
}
```

| Field          | Type    | Required | Description                                              |
| -------------- | ------- | -------- | -------------------------------------------------------- |
| `content_type` | string  | Yes      | MIME type of the file                                    |
| `total_size`   | integer | Yes      | Total file size in bytes (limited by plan storage quota) |
| `part_size`    | integer | No       | Part size in bytes (default: 25MB, min: 5MB, max: 25MB)  |

**Response: 201 Created**

```json
{
  "session_id": "session-abc123",
  "part_size": 26214400,
  "total_parts": 205,
  "expires_at": "2024-01-22T10:30:00Z"
}
```

**Notes:**

- Sessions expire after 7 days
- Subject to INSERT policy checks
- Part size is automatically adjusted to meet storage requirements

### Get upload session status

Retrieves the status of an upload session using the `X-Upload-Session` header.

```http
GET /storage/{bucket_name}/{path}
Authorization: Bearer <token>
X-Upload-Session: session-abc123
```

**Response: 200 OK**

```json
{
  "session_id": "session-abc123",
  "status": "uploading",
  "path": "videos/large-file.mp4",
  "content_type": "video/mp4",
  "total_size": 5368709120,
  "part_size": 26214400,
  "total_parts": 205,
  "parts_uploaded": 2,
  "bytes_uploaded": 52428800,
  "parts": [
    { "part_number": 1, "etag": "\"abc123\"", "size": 26214400 },
    { "part_number": 2, "etag": "\"def456\"", "size": 26214400 }
  ],
  "expires_at": "2024-01-22T10:30:00Z",
  "created_at": "2024-01-15T10:30:00Z"
}
```

### Upload part

Uploads a single part using PUT with session headers.

```http
PUT /storage/{bucket_name}/{path}
Authorization: Bearer <token>
X-Upload-Session: session-abc123
X-Part-Number: 1
Content-Type: application/octet-stream
```

**Request body:** Binary part data

**Response: 200 OK**

```json
{
  "part_number": 1,
  "etag": "\"abc123\"",
  "size": 26214400
}
```

**Notes:**

- Part numbers start at 1
- All parts except the last must be at least 5MB
- Parts can be uploaded in any order
- Re-uploading a part overwrites the previous upload

### Complete upload session

Completes a resumable upload using POST with session headers.

```http
POST /storage/{bucket_name}/{path}
Authorization: Bearer <token>
X-Upload-Session: session-abc123
X-Upload-Complete: true
```

**Response: 200 OK**

```json
{
  "object": {
    "id": "obj-xyz789",
    "bucket_id": "bucket-abc123",
    "name": "videos/large-file.mp4",
    "size": 5368709120,
    "mime_type": "video/mp4",
    "created_at": "2024-01-15T10:30:00Z",
    "updated_at": "2024-01-15T10:30:00Z"
  }
}
```

### Abort upload session

Aborts a resumable upload using DELETE with the session header.
The session and its uploaded parts are discarded without publishing an object.
Later status requests return `404 Not Found`.

```http
DELETE /storage/{bucket_name}/{path}
Authorization: Bearer <token>
X-Upload-Session: session-abc123
```

**Response: 200 OK**

```json
{
  "message": "upload session aborted"
}
```

### Resumable upload example

```bash
# 1. Create upload session for a 500MB file
curl -X POST "https://api.yourapp.com/storage/videos/movie.mp4" \
  -H "Authorization: Bearer $ACCESS_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{
    "content_type": "video/mp4",
    "total_size": 524288000
  }'

# Response: {"session_id": "session-123", "part_size": 26214400, "total_parts": 20, ...}

# 2. Upload parts (can be done in parallel)
curl -X PUT "https://api.yourapp.com/storage/videos/movie.mp4" \
  -H "Authorization: Bearer $ACCESS_TOKEN" \
  -H "X-Upload-Session: session-123" \
  -H "X-Part-Number: 1" \
  -H "Content-Type: application/octet-stream" \
  --data-binary @part1.bin

# 3. Check progress (optional)
curl "https://api.yourapp.com/storage/videos/movie.mp4" \
  -H "Authorization: Bearer $ACCESS_TOKEN" \
  -H "X-Upload-Session: session-123"

# 4. Complete upload after all parts are uploaded
curl -X POST "https://api.yourapp.com/storage/videos/movie.mp4" \
  -H "Authorization: Bearer $ACCESS_TOKEN" \
  -H "X-Upload-Session: session-123" \
  -H "X-Upload-Complete: true"
```

### Resumable upload limits

| Limit             | Value                                                   |
| ----------------- | ------------------------------------------------------- |
| Maximum file size | Limited by plan-based file size limit and storage quota |
| Minimum part size | 5MB                                                     |
| Maximum part size | 25MB                                                    |
| Default part size | 25MB                                                    |
| Maximum parts     | 10,000                                                  |
| Session expiry    | 7 days                                                  |

**Plan-based file size limits:**

- **HOBBY tier**: Maximum file size is configured per deployment (e.g., 100MB)
- **SUPERAGENT tier**: Higher limits available (e.g., 1GB or more)

Files exceeding the plan-based limit will be rejected with HTTP 413 at upload time (for simple uploads) or when creating a resumable upload session.

**Note:** The 25MB maximum part size is a memory safety limit. Each part is buffered in memory to support retries and error recovery. With a 25MB limit, even 100 concurrent uploads use at most ~2.5GB of memory.

### When to use resumable uploads

Use **simple upload** (`POST /storage/{bucket}/{path}` with `multipart/form-data`) for:

- Small files (under 100MB)
- Simple uploads that don't need resume capability
- Direct uploads from forms

Use **resumable upload** (`POST /storage/{bucket}/{path}` with `application/json`) for:

- Large files (over 100MB)
- Uploads over unreliable networks
- Files that need resume capability if interrupted
- Very large files (up to 5TB with sufficient plan quota)

### Session expiry

Upload sessions expire after 7 days. This is independent of token expiry - if your authentication token expires, you can re-authenticate and continue uploading to the same session using the session ID. The session is tied to the user who created it, so only that user (or a service key) can continue the upload.

## Rate limits

Storage operations are not rate limited per request. They draw on your
billing-cycle bandwidth allowance; once it is spent, storage requests are
rejected with `429 Too Many Requests` until the meter resets or the cap is
raised. See [Storage overview](../storage/overview.md#bandwidth).

## Examples

### Upload with curl

```bash
curl -X POST "https://api.yourapp.com/storage/avatars/profile.jpg" \
  -H "Authorization: Bearer $ACCESS_TOKEN" \
  -F "file=@./profile.jpg"
```

### Download with curl

```bash
curl "https://api.yourapp.com/storage/documents/report.pdf" \
  -H "Authorization: Bearer $ACCESS_TOKEN" \
  -o report.pdf
```

### List with pagination

```bash
# First page
curl "https://api.yourapp.com/storage/uploads?limit=50" \
  -H "Authorization: Bearer $ACCESS_TOKEN"

# Response includes next_cursor
# Next page
curl "https://api.yourapp.com/storage/uploads?limit=50&cursor=abc123" \
  -H "Authorization: Bearer $ACCESS_TOKEN"
```

## Admin endpoints

These endpoints are for platform administrators and require a platform user token (not anon/service keys).

### List all objects in project

Returns a paginated list of all storage objects across all buckets in the project.

```http
GET /projects/{projectId}/storage/objects
Authorization: Bearer <platform_token>
```

**Query parameters:**

| Parameter  | Type    | Description                            |
| ---------- | ------- | -------------------------------------- |
| `owner_id` | uuid    | Filter by owner user ID                |
| `page`     | integer | Page number (default: 1)               |
| `limit`    | integer | Items per page (default: 50, max: 100) |

**Response: 200 OK**

```json
{
  "data": [
    {
      "id": "obj-abc123",
      "bucket_id": "bucket-xyz",
      "bucket_name": "avatars",
      "name": "users/123/profile.jpg",
      "owner_id": "user-456",
      "is_public": false,
      "size": 102400,
      "mime_type": "image/jpeg",
      "created_at": "2024-01-15T10:30:00Z",
      "updated_at": "2024-01-15T10:30:00Z"
    }
  ],
  "page": 1,
  "limit": 20,
  "total": 150,
  "has_more": true
}
```

### Get storage statistics

Returns aggregate storage statistics for the project.

```http
GET /projects/{projectId}/storage/stats
Authorization: Bearer <platform_token>
```

**Response: 200 OK**

```json
{
  "bucket_count": 3,
  "object_count": 1250,
  "total_size": 5368709120
}
```

| Field          | Description                  |
| -------------- | ---------------------------- |
| `bucket_count` | Number of storage buckets    |
| `object_count` | Total number of stored files |
| `total_size`   | Total storage used in bytes  |
