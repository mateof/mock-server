# Callbacks

Many APIs answer first and report later: a payment provider accepts a charge and confirms it with a webhook a few seconds afterwards, a job queue accepts a job and calls back when it finishes. A route with **callbacks** does the same: after answering, it makes the requests you configured, on its own.

## Configuring them

In the route form, **Behaviour → Callbacks**, or over the API:

```http
PUT /api/v1/routes/42/callbacks
{
  "callbacks": [
    {
      "name": "confirmation",
      "url": "${APP_URL}/webhooks/payments",
      "delay_ms": 3000,
      "headers": [{ "name": "X-Signature", "value": "test" }],
      "body": "{\"paymentId\": {{response.body.id}}, \"order\": \"{{body.order}}\", \"status\": \"CONFIRMED\"}",
      "retries": 2,
      "when": "body.amount > 0"
    }
  ]
}
```

| Field | Default | Meaning |
|-------|---------|---------|
| `url` | required | `http(s)` address. Use an environment variable for the address of the app under test |
| `method` | `POST` | `GET`, `POST`, `PUT`, `PATCH` or `DELETE` |
| `headers` | none | List of `{ name, value }` |
| `body` | none | A JSON body gets `content-type: application/json` unless a header says otherwise |
| `delay_ms` | 0 | Wait after the answer has gone out (up to an hour) |
| `timeout_ms` | 10000 | How long to wait for the app to answer |
| `retries` | 0 | Extra attempts on network errors and `5xx` (up to 10). A `4xx` is not retried: the app answered no, it did not fail |
| `retry_delay_ms` | 1000 | Pause between attempts |
| `when` | always | A criteria expression, as in conditional responses. The callback is only sent when it is true |
| `active` | true | Switch one off without deleting it |

## What the templates see

URL, header values and body accept the same `{{...}}` placeholders as templated responses, plus the answer that was sent:

| Placeholder | Value |
|-------------|-------|
| `{{body.x}}`, `{{query.x}}`, `{{params.x}}`, `{{headers.x}}` | The request that triggered it |
| `{{response.status}}` | Status code that was answered |
| `{{response.body.x}}` | The answer's body, parsed when it is JSON |
| `{{uuid()}}`, `{{now()}}`, ... | Generators |
| `${NAME}` | Variables of the active environment |

`{{response.body.id}}` is what lets the confirmation carry the id the mock just generated, for example with `ms.store` in a mock script.

## Following them

- Callbacks are scheduled once the answer has actually been sent. A request that is never answered sends nothing.
- Each delivery is recorded in the log, and appears as the last step of the trace of the request that caused it.
- `GET /api/v1/callbacks` lists the ones waiting for their delay and the 200 most recent deliveries, with status, attempts and the bodies sent and received. `POST /api/v1/callbacks/cancel` stops pending ones.
- Callbacks travel with the route in exports, imports and duplicates.

MCP tools: `set_route_callbacks`, `list_callbacks` and `cancel_callbacks`.
