# Sessions and state between requests

## Why

A single Mock Server is usually shared: several tests run against it at the same time, in parallel CI jobs or in the same suite. Until sessions existed, everything that changes while the server runs was global. A test that advanced a stateful scenario advanced it for everybody, and switching a route to its failure variant switched it for every other test too.

A **session** isolates that runtime state per client. It does not copy routes: every session sees the same routes and configuration. What it keeps apart is:

| Kept per session | What it means |
|------------------|---------------|
| Scenario counters | Each session goes through a stateful scenario from its first step |
| Route overrides | A route can be turned on or off for one session only |
| `ms.store` | Data scripts keep between requests, for CRUD mocks |
| Log entries | Every entry records its session, so `verify_calls` can check only one |

## Choosing a session

Send the header:

```
X-Mock-Session: checkout-test-42
```

Requests without it use the session `default`, which behaves exactly as the server always did. Ids are trimmed to 128 characters, and the header is removed before a proxy route forwards the request to the backend.

Sessions that see no traffic expire after `MOCK_SERVER_SESSION_TTL_MINUTES` (60 by default). The `default` session never expires.

## A test with its own session

```js
const session = { 'X-Mock-Session': `checkout-${process.pid}` };

// Start clean
await api.post('/api/v1/sessions/checkout-123/reset');

// Switch this test to the failure variant; other tests keep the happy path
await api.post('/api/v1/sessions/checkout-123/routes/activate', { tag: 'payments-down', exclusive: true });

// Exercise the app with the header...
await app.get('/pay', { headers: session });

// ...and check only this test's calls
await api.post('/api/v1/verify/calls', { path: '/pay', session: 'checkout-123', times: 1 });
```

## State between requests: `ms.store`

Mock and proxy scripts get `ms.store`, which lives for as long as the session does:

```js
// Plain values
ms.store.set('token', { value: 'abc', exp: Date.now() + 60000 });
ms.store.get('token');

// Collections with ids, for a CRUD mock
const orders = ms.store.collection('orders');
orders.insert({ state: 'pending' });   // { state: 'pending', id: 1 }
orders.get(1);
orders.update(1, { state: 'paid' });   // merges, keeps the id
orders.replace(1, { state: 'void' });  // replaces, keeps the id
orders.remove(1);                      // true if it existed
orders.list();
orders.find(o => o.state === 'paid');
```

A `POST /orders` that stores what it receives and a `GET /orders` that lists it:

```js
// Mock script of POST /orders (status 201)
ms.response.setBody(ms.store.collection('orders').insert(ms.request.json()));

// Mock script of GET /orders
ms.response.setBody(ms.store.collection('orders').list());
```

What a script reads is a copy: changing an object returned by `get` does nothing until it goes through `set`, `update` or `replace`. If the script fails, nothing it wrote is kept. A store is limited to 5 MB per session.

`ms.session` tells a script which session it is running in.

### Seeding the data a test starts from

```http
PUT /api/v1/sessions/checkout-123/store
{ "collections": { "orders": [{ "state": "paid" }, { "state": "pending" }] } }
```

Items without `id` get the next number, as `insert` would have given them.

## API and MCP

| Method | Endpoint | What it does |
|--------|----------|--------------|
| GET | `/api/v1/sessions` | Sessions seen recently |
| GET | `/api/v1/sessions/{id}` | Counters, overrides and store of one |
| DELETE | `/api/v1/sessions/{id}` | Forget it |
| POST | `/api/v1/sessions/{id}/reset` | Start it over |
| POST | `/api/v1/sessions/{id}/routes/activate` | Turn routes on for it (selector, `exclusive`) |
| POST | `/api/v1/sessions/{id}/routes/deactivate` | Turn routes off for it |
| DELETE | `/api/v1/sessions/{id}/routes` | Drop its overrides |
| GET / PUT / DELETE | `/api/v1/sessions/{id}/store` | Read, seed or empty its store |
| PUT / DELETE | `/api/v1/sessions/{id}/store/{key}` | One value |
| POST | `/api/v1/reset` | Forget every session, counter and store |

`GET /api/v1/logs`, `/api/v1/logs/stats` and `/api/v1/scenarios` take `?session=`, and `verify/calls` takes `session` in its body.

The MCP server has `list_sessions`, `get_session`, `reset_session`, `set_session_routes_active` and `session_store`, and `query_logs`, `log_stats`, `verify_calls` and `reset_route_sequence` take `session`.
