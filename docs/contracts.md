# OpenAPI contracts

A mock can drift from the API it stands in for: a field gets renamed upstream, a parameter becomes required, and the mock keeps happily accepting what the real API now rejects. A **contract** is an OpenAPI document the server checks traffic against, so that drift shows up while testing instead of in production.

## Modes

| Mode | Request that breaks the contract | Response that breaks it |
|------|----------------------------------|-------------------------|
| `off` | Not checked | Not checked |
| `report` (default) | Answered as usual; flagged | Flagged |
| `enforce` | Answered `400`, as the real API would | Flagged |

Flagged means three places: a `contract` step in the request trace with every violation, the log, and the `X-Mock-Contract` response header (`ok`, or for example `request=1, response=2`). Responses are never changed: the mock answers what you configured.

The `400` of `enforce` mode looks like this:

```json
{
  "error": "The request does not match the contract",
  "code": "contract_violation",
  "contract": "Orders API",
  "operation": "POST /orders",
  "violations": [
    { "where": "body", "path": "/qty", "message": "must be >= 1" },
    { "where": "header x-tenant", "path": "", "message": "required header parameter \"x-tenant\" is missing" }
  ]
}
```

## Trying things the contract does not allow

Sometimes that is the point of the test. There are three ways out, from broad to narrow:

- Set the contract to `off`.
- Set **Contract validation** to *Off on this route* in the route form (`contract_validation: "off"` over the API or MCP).
- Send `X-Mock-Contract: off` with a single request.

## What is checked

- Path, query and header parameters: required ones are present and every value fits its schema (values in the URL are text, so `?page=3` passes an `integer`).
- The request body: required, a content type the operation accepts, and the JSON schema.
- The response: its status is declared (exactly, as `2XX`, or `default`) and a JSON body fits the schema.

OpenAPI 3.0 (including `nullable`), 3.1 (JSON Schema 2020-12) and Swagger 2.0 are supported. `$ref`, recursive schemas included, are resolved against the document, and external references are bundled into it when the contract is added. A request matches the most specific operation: `/orders/latest` wins over `/orders/{id}`.

Paths are matched after a prefix: `servers[0].url` (or `basePath` in Swagger 2) unless the contract sets its own. Use `/` for routes that live at the root. Requests that no active contract describes are not touched.

For proxy routes the request is checked before it is forwarded; an `enforce` violation is answered without calling the backend.

## Adding one

In the panel: **Tools → OpenAPI contracts**, paste the document, pick a file or give a URL. When importing routes from OpenAPI, tick *Also keep it as a contract* to check traffic against the same document, with the same prefix as the imported routes.

Over the API:

```http
POST /api/v1/contracts
{ "name": "Orders API", "url": "https://example.com/openapi.yaml", "mode": "report" }
```

Before configuring a mock, `POST /api/v1/contracts/validate` tells whether the real API would accept a request (and a response), without sending anything.

| Method | Endpoint | What it does |
|--------|----------|--------------|
| GET | `/api/v1/contracts` | Contracts and their mode |
| POST | `/api/v1/contracts` | Add one, from `content` or `url` |
| GET | `/api/v1/contracts/{id}` | One, with `?include_document=true` for the document |
| PATCH | `/api/v1/contracts/{id}` | Change mode, prefix, response checking or document |
| DELETE | `/api/v1/contracts/{id}` | Remove it |
| POST | `/api/v1/contracts/validate` | Dry run |

MCP tools: `list_contracts`, `add_contract`, `update_contract`, `delete_contract` and `validate_against_contract`.
