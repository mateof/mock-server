# Mocks as code: the mocks folder

The startup auto-import (`data/import`) is a one-way door: it imports what it finds and **deletes** it. That suits seeding a fresh container, not keeping mocks next to the tests that use them. The **mocks folder** is the other way round: the files stay where they are, and the server keeps its routes in step with them.

```bash
MOCK_SERVER_MOCKS_DIR=/app/mocks
```

```yaml
# docker-compose.yml
services:
  mockserver:
    image: ghcr.io/mateof/mock-server:latest
    environment:
      - MOCK_SERVER_MOCKS_DIR=/app/mocks
    volumes:
      - ./mocks:/app/mocks:ro
```

## The files

Every `.yaml`, `.yml` or `.json` file in the folder (subfolders included, hidden files ignored) describes routes with the **same fields as `POST /api/v1/routes`**, plus three that go beyond a single call:

```yaml
# mocks/payments.yaml
routes:
  - method: post
    path: /payments
    status: 201
    response: { id: "{{uuid()}}", state: pending }
    templating: true
    callbacks:
      - url: ${APP_URL}/webhooks/payments
        delay_ms: 2000
        body: '{"paymentId": "{{response.body.id}}", "status": "CONFIRMED"}'

  - method: get
    path: /payments/status
    sequence:
      - response: '{"state":"pending"}'
        repeat: 2
      - response: '{"state":"done"}'
    docs: |
      Polls twice as pending, then done.
```

- `response` can be written as YAML or JSON; it is stored as JSON text.
- `status` is a shorthand for `status_code`. `response_type` defaults to `json`.
- `sequence` (and `sequence_mode`), `callbacks` and `docs` are applied after the route is saved.
- A file can also be a plain list of routes, a single route, or a Mock Server export (`data.json`), which is imported as is.

## The folder is the source of truth

- A route that comes from a file remembers which one. In the panel it shows a notice, and the API returns it as `source_file`.
- Editing the file updates its routes; removing a route from the file, or the file itself, removes the route. Routes whose definition did not change are left alone, so their scenario counters are not reset.
- Changing such a route in the panel lasts until the file is edited again. To keep a change, make it in the file.
- Routes created by hand are never touched. If a file describes a method and path that a hand-made route already answers, the file's route is not created and the clash is reported.
- A file that cannot be read keeps its routes as they were, and the error is reported, so a typo mid-edit does not wipe a set of mocks.
- The server never writes to, moves or deletes anything in the folder.

Changes are picked up on their own, with file watching plus a check every `MOCK_SERVER_MOCKS_POLL_SECONDS` (5 by default, `0` to turn it off), because folders mounted into a container do not always report changes.

`GET /api/v1/mocks-dir` shows the files, how many routes each gave, errors and clashes; `POST /api/v1/mocks-dir/sync` reads the folder right away. The MCP tool is `mocks_dir`.
