# Event Filtering Semantics

This reference describes the filtering behavior of the listener's event-related
HTTP query surfaces. These routes do **not** share one query parser, so their
parameters, defaults, matching rules, and error behavior differ.

The source of truth is:

- [`events-server.ts`](../listener/src/api/events-server.ts) for route parsing
- [`ledger-range-validator.ts`](../listener/src/utils/ledger-range-validator.ts)
  for historical ledger validation
- [`request-validator.ts`](../listener/src/middleware/request-validator.ts)
  for export request validation
- [`data-export-service.ts`](../listener/src/services/data-export-service.ts)
  for event export SQL predicates
- [`notification-search-service.ts`](../listener/src/services/notification-search-service.ts)
  for notification/event search SQL predicates

## Endpoint summary

| Endpoint | Filter parameters | Default behavior |
| --- | --- | --- |
| `GET /api/events` | `limit` only | Returns the newest registry events, up to the normalized limit |
| `GET /api/events/history` | `fromLedger`, `toLedger` | Both are required; the ledger range is inclusive |
| `GET` or `POST /api/admin/export` and `/api/export` | Event export filters described below | Exports all event records when no event filter is supplied |
| `GET /api/notifications/search` | `q`, `sender`, `txHash`, `eventId`, `status`, `type`, `startDate`, `endDate`, `limit`, `offset`, `sortBy` | Searches scheduled and processed records with no filters when all are omitted |

The `/api/admin/export` and `/api/export` routes are aliases. They require
authentication and an authorized export scope.

## Event feed: `GET /api/events`

This route supports pagination only. It does **not** support `eventType`,
`contractAddress`, `since`, or other event filters. Unknown query keys are
ignored.

| Parameter | Type | Default | Behavior |
| --- | --- | --- | --- |
| `limit` | query string | `20` | Parsed with `parseInt`; then normalized to the range `1..100` |

Examples:

```text
GET /api/events?limit=25
GET /api/events?limit=abc
GET /api/events?eventType=TaskCreated
```

`limit=25` returns at most 25 registry entries. `limit=abc` does not return a
400: it becomes `undefined`, then the shared pagination parser applies the
default of 20. `limit=0` is normalized to 1, negative values are normalized to
1, and values above 100 are normalized to 100.

`eventType=TaskCreated` is ignored by this route, so the response still
contains the normal event feed. The response is always a 200 success envelope:

```json
{
  "success": true,
  "data": {
    "count": 0,
    "events": []
  }
}
```

The `count` field is the registry's total count, not the number of entries in
the returned `events` array.

## Historical event range: `GET /api/events/history`

Both parameters are required.

| Parameter | Type | Default | Matching behavior |
| --- | --- | --- | --- |
| `fromLedger` | integer query string | none | Inclusive lower bound |
| `toLedger` | integer query string | none | Inclusive upper bound |

The parser converts the strings with `Number()`, validates that both values
are integers, and applies these bounds:

- minimum: `1`
- maximum: `4_294_967_295` (`2^32 - 1`)
- `fromLedger <= toLedger`
- range width: `toLedger - fromLedger + 1 <= 10_000`

The registry predicate is `event.ledger >= fromLedger &&
event.ledger <= toLedger`. Therefore, a one-ledger request such as
`fromLedger=100&toLedger=100` includes events at ledger 100.

Valid example:

```text
GET /api/events/history?fromLedger=100&toLedger=200
```

Response:

```json
{
  "success": true,
  "data": {
    "count": 0,
    "startLedger": 100,
    "endLedger": 200,
    "events": []
  }
}
```

Invalid examples:

```text
GET /api/events/history
GET /api/events/history?fromLedger=200&toLedger=100
GET /api/events/history?fromLedger=1.5&toLedger=100
GET /api/events/history?fromLedger=1&toLedger=10001
```

All four return HTTP 400 with `ErrorCode.BAD_REQUEST`. The response uses the
standard error envelope. For example, a missing `toLedger` produces:

```json
{
  "success": false,
  "error": {
    "code": "BAD_REQUEST",
    "message": "Invalid ledger range",
    "details": {
      "error": "Validation failed",
      "details": [
        {
          "field": "toLedger",
          "message": "is required"
        }
      ]
    }
  }
}
```

An inverted range reports `startLedger` as `must be <= endLedger`. A range wider
than 10,000 ledgers reports `range too large` on `endLedger`. A
`correlation_id` may also be present.

## Event export: `GET`/`POST /api/admin/export` and `/api/export`

These routes export processed event records. `GET` reads query-string values;
`POST` reads a JSON object. The route validates the request before calling the
export service.

### Supported event-filter parameters

| Parameter | Type | Default | Matching behavior |
| --- | --- | --- | --- |
| `eventType` | string | none | Exact match against `processed_events.event_type`; case-sensitive |
| `contractAddress` | string | none | Exact match against `processed_events.contract_address`; case-sensitive |
| `status` | string | none | Exact match after the input is converted to uppercase |
| `from` or `fromDate` | date string | none | Inclusive lower bound on `processed_at` |
| `to` or `toDate` | date string | none | Inclusive upper bound on `processed_at` |

The route passes `from` first and `fromDate` second:

```ts
rawFilters.from || rawFilters.fromDate
```

Thus, when both aliases are present and `from` is truthy, `from` wins.
The same precedence applies to `to` and `toDate`.

The route also supports export controls:

| Parameter | Type | Default | Behavior |
| --- | --- | --- | --- |
| `type` | string | `all` | Allowed values: `notifications`, `events`, `all` |
| `format` | string | `json` | Allowed values: `json`, `csv` |
| `includeSensitive` | boolean or `"true"` | `false` | `true` or the string `"true"` enables sensitive fields |
| `limit` | integer | `1000` | `POST` JSON: `1..10000`; `GET` query strings currently fail validation |
| `offset` | integer | `0` | `POST` JSON: `>= 0`; `GET` query strings currently fail validation |

`ledgerNumber` and `txHash` exist on the internal `EventExportFilter` interface,
but the HTTP route does not copy them from query/body parameters to
`eventFilters`. They are therefore not supported HTTP filter parameters.

### Combined filter behavior

Every supplied event predicate is joined with SQL `AND`:

```sql
WHERE event_type = ?
  AND contract_address = ?
  AND status = ?
  AND processed_at >= ?
  AND processed_at <= ?
```

Consequences:

- filters are intersected, not ORed
- no comma-separated or repeated-value union is supported
- `eventType=*` is a literal exact value, not a wildcard
- `contractAddress=*` is a literal exact value, not a wildcard
- `status=completed` is converted to `COMPLETED`
- date bounds are inclusive (`>=` and `<=`)
- an inverted date range (`from > to`) is accepted but returns no records
- omitted filters do not add predicates
- repeated GET keys are overwritten by the last value because the route stores
  one value per key with `queryParams[key] = val`

The export service clamps `limit` to `1..10000` and `offset` to `>= 0`.
The request schema additionally rejects `limit` outside `1..10000` and
negative offsets before the service runs.

### Valid examples

Use `type=events` to return only processed event records:

```text
GET /api/export?type=events&eventType=TaskCreated&contractAddress=CABC&status=completed&fromDate=2026-01-01&toDate=2026-01-31
```

This request returns HTTP 200 with the standard success envelope. Relevant
fields are shown below; `exportedAt`, `version`, and `durationMs` are dynamic:

```json
{
  "success": true,
  "data": {
    "metadata": {
      "exportedAt": "<ISO timestamp>",
      "version": "1.0.0",
      "type": "events",
      "format": "json",
      "redacted": true,
      "totalEvents": 0,
      "filtersApplied": {
        "eventType": "TaskCreated",
        "contractAddress": "CABC",
        "status": "completed",
        "fromDate": "2026-01-01",
        "toDate": "2026-01-31"
      }
    },
    "events": [],
    "durationMs": "<elapsed milliseconds>"
  }
}
```

`durationMs` is the real elapsed duration, and `totalEvents` reflects the
number of returned records.

For pagination, use a POST JSON body because GET query values are strings:

```http
POST /api/export
Content-Type: application/json

{
  "type": "events",
  "eventType": "TaskCreated",
  "limit": 100,
  "offset": 0
}
```

The request schema accepts JSON numbers and returns HTTP 200.

### Invalid examples and actual responses

An unknown export type returns HTTP 400:

```text
GET /api/export?type=bogus
```

```json
{
  "success": false,
  "error": {
    "code": "BAD_REQUEST",
    "message": "Validation failed: Field 'type' must be one of: notifications, events, all",
    "details": [
      {
        "field": "type",
        "message": "Field 'type' must be one of: notifications, events, all"
      }
    ]
  }
}
```

The GET parser passes every query value as a string. The request schema expects
`limit` and `offset` to be JSON numbers, so these GET queries currently return
HTTP 400:

```text
GET /api/export?type=events&limit=10
GET /api/export?type=events&offset=0
```

For `limit=10`, the response is:

```json
{
  "success": false,
  "error": {
    "code": "BAD_REQUEST",
    "message": "Validation failed: Field 'limit' must be an integer",
    "details": [
      {
        "field": "limit",
        "message": "Field 'limit' must be an integer"
      }
    ]
  }
}
```

The validated `fromDate`/`toDate` aliases also reject malformed dates with HTTP
400:

```text
GET /api/export?type=events&fromDate=not-a-date
```

```json
{
  "success": false,
  "error": {
    "code": "BAD_REQUEST",
    "message": "Validation failed: Field 'fromDate' must be a valid date or ISO string",
    "details": [
      {
        "field": "fromDate",
        "message": "Field 'fromDate' must be a valid date or ISO string"
      }
    ]
  }
}
```

`from` and `to` are aliases, but they are not fields in the request schema.
Malformed `from`/`to` values therefore bypass the 400 validation and can reach
`new Date(...).toISOString()`, which throws. The route catches that failure and
returns HTTP 500 with `INTERNAL_ERROR`:

```json
{
  "success": false,
  "error": {
    "code": "INTERNAL_ERROR",
    "message": "An internal server error occurred. Please try again later.",
    "details": []
  }
}
```

Use `fromDate` and `toDate` for validated GET date filters.

## Notification search: `GET /api/notifications/search`

This endpoint searches both scheduled notifications and processed events.
It is not the event export endpoint, but it exposes event-related filters.

| Parameter | Type | Default | Matching behavior |
| --- | --- | --- | --- |
| `q` | string | none | Partial SQL `LIKE` match across source-specific fields |
| `sender` | string | none | Partial match on scheduled `target_recipient`; ignored for processed events |
| `txHash` | string | none | Partial match on processed `tx_hash`; ignored for scheduled notifications |
| `eventId` | string | none | Partial match on `event_id` in both sources |
| `status` | string | none | Exact match after input is converted to uppercase |
| `type` | string | none | Exact match after input is converted to lowercase |
| `startDate` | date string | none | Inclusive lower bound on `created_at` or `processed_at` |
| `endDate` | date string | none | Inclusive upper bound on `created_at` or `processed_at` |
| `limit` | integer query string | `20` | Parsed with `parseInt`; normalized to `1..100` |
| `offset` | integer query string | `0` | Parsed with `parseInt`; negative values become `0` |
| `sortBy` | enum string | `newest` | `newest`, `oldest`, or `status`; other values become `newest` |

`q` uses `%value%` patterns. SQLite `LIKE` is case-insensitive for ASCII text
by default. `status` and `type` are normalized by the service, but `q`,
`sender`, `txHash`, and `eventId` are passed to `LIKE` without explicit
case-normalization.

Date-only values are expanded to full UTC days:

- `startDate=2026-01-15` becomes `2026-01-15T00:00:00.000Z`
- `endDate=2026-01-15` becomes `2026-01-15T23:59:59.999Z`

ISO datetime strings are left unchanged. Bounds are inclusive.

Multiple supplied predicates are combined with `AND` within each source.
The scheduled and processed result sets are then merged and sorted. A filter
that applies only to one source is ignored for the other source; for example,
`sender` never filters processed events, and `txHash` never filters scheduled
notifications.

This route does not validate enum values or dates before querying:

- `status=bogus` returns HTTP 200 with an empty result set, not HTTP 400
- `type=bogus` returns HTTP 200 with an empty result set
- `limit=abc` returns HTTP 200 with the default page size
- `sortBy=bogus` returns HTTP 200 and uses `newest`
- malformed date strings are passed to SQL comparisons and normally produce
  an empty result set rather than a 400 response

Database failures return HTTP 500 through the operational error handler.

## Quick compatibility checklist

- Use `fromLedger`/`toLedger` for inclusive historical ledger filtering.
- Use `eventType` and `contractAddress` only on the export/search surfaces
  where they are documented.
- Do not expect `GET /api/events?eventType=...` to filter events.
- Do not use `*` as a wildcard in exact-match export filters.
- Use `fromDate`/`toDate` for validated export date queries.
- Use POST JSON numbers when exporting with `limit` or `offset`.
- Remember that export filters are intersected with `AND`.
