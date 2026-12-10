# MockServer

<p align="center">
  <a href="https://github.com/mateof/mock-server/actions/workflows/test.yml"><img alt="CI" src="https://img.shields.io/github/actions/workflow/status/mateof/mock-server/test.yml?branch=main&amp;label=CI&amp;logo=github"></a>
  <a href="https://github.com/mateof/mock-server/pkgs/container/mock-server"><img alt="GHCR image" src="https://img.shields.io/badge/ghcr.io-image-2496ED?logo=docker&amp;logoColor=white"></a>
  <a href="https://nodejs.org/"><img alt="Node.js" src="https://img.shields.io/badge/Node.js-Express-339933?logo=nodedotjs&amp;logoColor=white"></a>
  <a href="LICENSE"><img alt="License" src="https://img.shields.io/github/license/mateof/mock-server"></a>
  <a href="https://github.com/mateof/mock-server/commits/main"><img alt="Last commit" src="https://img.shields.io/github/last-commit/mateof/mock-server"></a>
</p>

A powerful HTTP mocking and proxying application built with Express.js and Node.js. It provides a web-based interface for configuring dynamic mock routes, managing HTTP requests, and proxying traffic to backend servers.

<img width="2974" height="1459" alt="image" src="https://github.com/user-attachments/assets/f40d6512-2237-4898-9741-1d1b9c335bce" />


## Features

### Route Management
- Create, read, update, delete mock routes
- Support for multiple HTTP methods (GET, POST, PUT, DELETE, PATCH, OPTIONS, HEAD, ANY)
- Regex pattern matching for advanced route matching
- Route prioritization with automatic order management
- Enable/disable routes without deletion

### Response Types
| Type | Description |
|------|-------------|
| **JSON** | JSON object responses |
| **XML** | XML document responses |
| **SOAP** | SOAP envelope responses |
| **Text** | Plain text responses |
| **HTML** | HTML document responses |
| **Page** | EJS template rendering |
| **File** | Upload and serve files (up to 50MB) |
| **Empty** | Empty 204 responses |
| **GraphQL** | GraphQL endpoint with per-operation mock/proxy support |
| **WebSocket** | WebSocket endpoint with configurable message handlers |
| **SSE** | `text/event-stream` with timed events and optional looping |
| **Proxy** | Forward requests to backend servers |
| **Redirect** | HTTP 301 redirects |

### Advanced Features

- **Active Wait Mode** - Block requests until manually triggered from UI
  - Optional limit per route (or `MOCK_SERVER_WAIT_TIMEOUT_MS`): the request is released on its own with its response, so a test run never hangs
  - A request whose client gives up leaves the pending list instead of staying there forever
  - Allows testing timeout scenarios
  - Supports custom response overrides before release

- **Regex Route Matching** - Test routes with regex patterns in UI
  - Validation with test URL
  - Separate path extraction for proxies

- **Server-Sent Events** - `text/event-stream` responses with timed events
  - The body is the event list: name, data and the delay before each one
  - Optional looping, for heartbeats
  - Stops cleanly when the client disconnects
  - See [SSE Documentation](docs/sse.md) for details

- **Environments** - The same routes pointed at a different backend, without editing them
  - `${BACKEND_URL}` in the proxy target, the response body and the headers
  - Switch environment from the top bar; the proxy target resolves per request, so it takes effect at once
  - Undefined variables are left as written and surfaced as warnings, never silently blanked
  - `ms.env.get/set` from scripts: one route stores a token, the rest use `${TOKEN}`
  - See [Environments Documentation](docs/environments.md) for details

- **Route Documentation** - Instructions on each route, readable and writable by an assistant
  - Its own section in the route form, not a three-line box buried in metadata
  - Markdown by convention: what it simulates, how to call it, what to watch out for
  - `list_routes` flags documented routes and can return the docs in one call
  - `get_route_docs` / `set_route_docs` touch only that field, so nothing else can be lost
  - Searchable: the docs are matched by the route search

- **Call Verification** - Assert what actually happened, from the assistant
  - "Was /orders called, how many times, and with what body?"
  - Expectations (`times`, `at_least`, `at_most`) come back as pass or fail
  - Matches on path, method, resulting status and a substring of the request body
  - Turns the server into a contract-testing tool: build the flow, run it, check it

- **Bulk Actions** - Act on a selection instead of route by route
  - Add and remove tags, apply latency and faults, duplicate, reset scenarios, export
  - Enable, disable and delete, all from a bar that appears only when something is selected
  - Mirrored over MCP with `set_routes_tags`, `delete_routes` and `set_routes_active`

- **Bulk Enable and Disable** - Turn whole sets of routes on or off
  - By selection, or by tag straight from the tag filter
  - "Disable everything tagged payments" makes tags operational, not just labels
  - Disabling lets traffic fall through to a proxy again without deleting the mocks
  - `set_routes_active` over MCP, by ids or by tag name

- **Per-Route Usage** - See which routes are actually used, and which are dead
  - Calls, last use, average duration and error count, under each route in the list
  - Taken from the log, so retention bounds it
  - `route_usage` over MCP, for finding dead routes before a cleanup

- **Scripts on Mock Routes** - The same `ms.*` engine the proxy uses, now on mocks
  - Runs last: after conditions, the scenario step and templating
  - Reads the request (`ms.request.json()`, headers, query) and rewrites code, headers and body
  - The escape hatch for whatever the declarative features cannot express
  - See [Scripting Documentation](docs/proxy-scripting.md) for details

- **Stateful Scenarios** - Answer differently depending on how many times a route was called
- **HTTPS** - A second port with HTTPS and a local CA to trust once per device (iOS apps, Secure cookies), or a certificate of your own. See [HTTPS](docs/https.md)
- **Mocks Folder** - Keep mocks as YAML or JSON files next to your tests; the server follows the folder as its source of truth and never writes to it. See [Mocks folder](docs/mocks-dir.md)
- **Import Traffic** - Turn a HAR from DevTools, a Postman collection with examples or a curl command into mock routes. See [Importing traffic](docs/traffic-import.md)
- **Callbacks** - After answering, a route calls a URL on its own (a payment confirmation, a job finished), with the request and the answer available in templates. See [Callbacks](docs/callbacks.md)
- **OpenAPI Contracts** - Check traffic against the API's contract: flag what breaks it, or answer the `400` the real API would give. Can be switched off per contract, per route or per request. See [Contracts](docs/contracts.md)
- **Sessions** - Tests running in parallel each get their own scenario counters, active routes and stored data, with an `X-Mock-Session` header. See [Sessions](docs/sessions.md)
- **State Between Requests** - `ms.store` keeps values and collections across requests, for CRUD mocks that remember what was created
  - First `pending`, then `processing`, then `done`: what simulates a polling flow
  - A step can cover several consecutive calls, and the sequence can stick on the last or loop
  - `callCount` is also available inside conditional criteria and templates
  - See [Scenarios Documentation](docs/scenarios.md) for details

- **Dynamic Responses** - Echo the request, generate values, stop returning the same id forever
  - `{{body.userId}}`, `{{query.page}}`, `{{params.id}}`, `{{headers.x-request-id}}`
  - Generators: `{{uuid()}}`, `{{now('+7d')}}`, `{{randomInt(1,100)}}`, `{{pick('a','b')}}`
  - Fallbacks with `??`, and casts so a query parameter can enter JSON as a number
  - Off by default per route, because a response can legitimately contain `{{...}}`
  - See [Dynamic Responses Documentation](docs/templating.md) for details

- **Latency and Fault Injection** - Make a route slow, unreliable, or both
  - Fixed or random delay, per route, on mocks and proxies alike
  - Failure rate as a percentage, answering an error code, dropping the connection, or answering with no body
  - On a proxy the delay happens before calling the backend, and an injected fault never reaches it
  - This is what exercises timeouts, retries and degradation, which an instant mock cannot
  - See [Latency and Faults Documentation](docs/faults.md) for details

- **Traffic Recording** - Turn real traffic into mocks instead of writing them by hand
  - Recording mode on a proxy route: every backend response becomes a mock route
  - "Save as mock" on any line of the log, and bulk conversion from the current filters
  - Recorded routes are created inactive, so they do not shadow the proxy that captured them
  - Available over MCP: "mock everything that went through /orders in the last hour"
  - See [Recording Documentation](docs/recording.md) for details

- **Custom Headers** - Add, modify, or remove response headers
  - Array-based configuration: `{action: "set"|"remove", name, value}`
  - Applied to both mock and proxy responses

- **Request/Response Logging** - Real-time terminal-style console
  - Color-coded by type
  - Detailed proxy logs with collapsible request/response bodies
  - Export logs to file

- **GraphQL Mocking** - Full GraphQL endpoint simulation
  - Import schema from any GraphQL endpoint via introspection
  - Auto-generate mock operations with placeholder values
  - Per-operation proxy/mock hybrid mode
  - Selection set filtering (return only requested fields)
  - Multi-root-field query support with combined mock/proxy results
  - Built-in GraphiQL IDE with autocomplete and documentation
  - See [GraphQL Documentation](docs/graphql.md) for details

- **WebSocket Mocking** - Full WebSocket endpoint simulation
  - On-connect, on-message (pattern matching), and periodic message handlers
  - Real-time client management panel (view, send messages, disconnect)
  - Exact text and regex pattern matching for incoming messages
  - Configurable delays and intervals
  - See [WebSocket Documentation](docs/websocket.md) for details

- **Proxy Configuration** - Forward requests to backend services
  - Prefix or regex-based route matching
  - Request/response header modification
  - Automatic decompression of gzipped responses

- **Persistent Log & Log Viewer** - Every request is recorded, not just streamed
  - Grafana-style screen at `/logs`: time range (presets or a custom one down to the second), level, type, method, status, free text and minimum duration
  - The same panel opens over the route list from the top bar, so checking what a route just did does not mean leaving the list and losing its filters and selection
  - Stacked histogram over time, summary tiles and expandable detail with the proxied headers and bodies
  - Live tail, per-filter clear and scoped clearing (only what the filters match)
  - Bounded retention (`MOCK_SERVER_LOG_MAX_ROWS`, 50000 by default) so it cannot eat the volume
  - Queryable over MCP with `query_logs`, `log_stats` and `get_trace`

- **Request Tracing** - Every request carries a trace id and records the steps it went through
  - Which route matched, which condition won, what each script did, what was asked of the backend and what came back
  - The id travels back in the `X-Mock-Trace-Id` response header, so an answer can be correlated with its trace
  - Clicking a log line filters the log down to that one request; a button opens a walkthrough with a timeline showing where the time went
  - Steps go only to the stored log, never to the live console, which would be unreadable with several lines per request
  - Turn the steps off with `MOCK_SERVER_TRACE_STEPS=false` if you would rather keep the log small

- **Update Notice** - The footer shows the running version and tells you when a newer one is published
  - The server queries GHCR, not the browser: no CORS trouble and one check per instance instead of one per tab
  - Lazy with a cache, so an idle instance never contacts the registry
  - Fails silently: an instance with no internet simply shows nothing
  - Turn it off entirely with `MOCK_SERVER_UPDATE_CHECK=false`

- **HTTP API & Swagger Screen** - Drive the server from another application
  - Versioned API at `/api/v1`: create routes, switch mocks on and off, read the log, assert what was called
  - Turn one set of mocks on and the competing ones off in a single call, which is what a test run needs between cases
  - Routes are addressed by tag, method or path, so a script never has to learn the ids the database assigned
  - Routes that answer with a file are created and updated over the same endpoints, as multipart
  - Swagger UI at `/api-docs`, served from the panel and reading the contract from the server itself
  - Open by default; close it with `MOCK_SERVER_API_AUTH=required` and a token
  - See [HTTP API Documentation](docs/api.md) for details

- **MCP Server** - Let an AI assistant build your mock flows
  - Create a connection from **Tools → MCP Connection**, copy the command, paste it into your terminal
  - Streamable HTTP endpoint at `/mcp` with Bearer token auth
  - Tools to list, create, edit and delete routes, set conditions and proxy transforms
  - Validation tools so the assistant can check scripts, criteria and regex before saving
  - See [MCP Documentation](docs/mcp.md) for details

- **Proxy Transforms & Scripting** - Turn a proxy route into a small BFF
  - Add or remove request headers and query parameters from the UI
  - JavaScript request/response scripts with a Postman-like `ms.*` API
  - Reshape bodies, rewrite paths, change status codes
  - Short-circuit with `ms.respond()` to answer without calling the backend
  - Variables shared between the request and response scripts
  - See [Proxy Scripting Documentation](docs/proxy-scripting.md) for details

## Technology Stack

- **Backend:** Express.js, Node.js 20
- **Database:** SQLite3
- **Real-time:** Socket.IO
- **Frontend:** EJS templates, Bootstrap 5, jQuery, DataTables
- **File Handling:** Multer
- **Container:** Docker, Docker Compose

## Installation

### Prerequisites
- Node.js 20+
- npm or yarn

### Local Development

```bash
# Clone the repository
git clone <repository-url>
cd mockserver/code

# Install dependencies
npm install

# Start in development mode (with auto-reload)
npm run start:local

# Start in production mode
npm start
```

The application will be available at `http://localhost:3880`

## Desktop App

Mock Server also ships as a desktop app for macOS, Windows and Linux. It is the same server and the same panel, in a window and in the tray, with nothing to install beforehand. Download it from the [latest release](https://github.com/mateof/mock-server/releases/latest):

| System | File |
|--------|------|
| macOS, Apple Silicon | `Mock-Server-<version>-mac-arm64.dmg` |
| macOS, Intel | `Mock-Server-<version>-mac-x64.dmg` |
| Windows | `Mock-Server-<version>-win-x64.exe` |
| Linux | `Mock-Server-<version>-linux-x86_64.AppImage` or `-linux-arm64.AppImage` |

The installers are not signed. On macOS, the first time, open the app from System Settings, Privacy & Security, Open Anyway. On Windows, SmartScreen asks once: More info, Run anyway.

**Updates install themselves.** The app checks GitHub for a newer release when it starts and every six hours (*Buscar actualizaciones automáticamente* in the tray turns that off), and *Buscar actualizaciones* checks right away. An update is downloaded, checked against the SHA-256 published with the release and, on macOS, against the app's identifier, version, processor and signature, then installed when you choose *Instalar … y reiniciar*. The new copy carries no quarantine flag, so macOS does not ask for permission again, and if anything goes wrong the previous version stays in place and says why. On Windows the installer runs silently for your user, without asking for administrator rights; on Linux the AppImage file is replaced. A copy that cannot update itself (run from the disk image, from the Downloads quarantine, or not installed) links to the release instead.

What changes from Docker:

- **Port 3880**, as in the image. If it is taken (for example by a Mock Server container), the app picks another one and says so. *Puerto: cambiar…* in the tray sets another one.
- **Only this machine can reach it** until you tick *Permitir acceso desde la red* in the tray (the desktop menus are in Spanish). Closing the window keeps the server running in the tray, so the mocks and the MCP keep answering; *Salir* stops it.
- **Your data lives in the app's data folder** (*Archivo, Mostrar la carpeta de datos*). *Archivo, Importar datos de otra instalación* takes a copy of a `database.db` from a repository checkout or from a Docker volume, together with its `uploads/` folder. The original is not modified, and whatever the app had before is moved to `~/.mock-server/desktop-backups`.
- **The MCP works the same**: Tools, MCP connection shows the command with the address the panel was opened on.
- **Tray extras**: *Usar una carpeta de mocks…* points the app at a [mocks folder](docs/mocks-dir.md); *Abrir al iniciar sesión* starts it hidden in the tray when you log in (macOS, Windows, and Linux with the AppImage); and when [HTTPS](docs/https.md) is on, *Copiar enlace HTTPS* copies its address.

### Access from other machines

With *Permitir acceso desde la red* on, the tray shows the address for other machines, and *Pedir clave de acceso a otros equipos* chooses whether they need the access key:

- **With access key** (the default): other machines call the mocks with no change, but the panel asks for the key before letting them in, and `/api`, `/api/v1` and `/mcp` answer 401 without it. Scripts and assistants send it as `Authorization: Bearer <key>` or `X-API-Key: <key>`. The tray copies the key and can generate a new one, which signs everybody out. Whoever signed in sees a *Sign out* button in the panel, and five wrong keys from one address lock it out for 15 minutes.
- **Without access key**: anybody on your network can manage the server. That includes running code on your machine through route scripts and conditions, so only do this on a network you trust.

The connection is plain `http`: the key travels in the clear, and from other machines the panel's copy buttons do not work because browsers only allow them on secure connections.

The same protection works in Docker with `MOCK_SERVER_ACCESS_KEY`. Requests that reach the container through a published port do not come from its loopback, so every client needs the key, except for the mocks:

```yaml
environment:
  - MOCK_SERVER_ACCESS_KEY=change-me-to-something-long
```

### Building the desktop app

```bash
cd desktop
npm ci
npm run dev                                   # run it from the source
npm run dist                                  # installer for this machine
npm run dist:mac-arm64                        # or one target: dist:mac-arm64, dist:mac-x64, dist:win-x64, dist:linux-x64, dist:linux-arm64
npm run dist:all                              # every installer
node scripts/dist.js mac-arm64 win-x64        # several targets in one go
```

The installers land in `desktop/dist`. A version bump in `code/package.json` that reaches `main` publishes the image and a GitHub release with every installer.

## Docker Deployment

### Docker Compose

```bacd code
version: '3.4'

services:
  mockserver:
    image: ghcr.io/mateof/mock-server:latest
    container_name: mockserver
    restart: unless-stopped
    environment:
      - GENERIC_TIMEZONE=Europe/Madrid
      - TZ=Europe/Madrid
    #   NODE_ENV: production
    #   WS_PORT: 3880
    volumes:
      - /your/folder/data:/app/data
    ports:
      - 3880:3880

```

## Using Docker Compose

```bash
cd code

# Build and start
docker compose up -d --build

# Force rebuild without cache
docker compose build --no-cache
docker compose up -d

# Or in a single command
docker compose up -d --build --force-recreate

# Remove old image and rebuild
docker compose down --rmi local
docker compose up -d --build
```

### Using Podman Compose

```bash
# Force rebuild without cache
podman compose build --no-cache
podman compose up -d

# Or in a single command
podman compose up -d --build --force-recreate

# Remove old image and rebuild
podman compose down --rmi local
podman compose up -d --build
```

## Configuration

### Environment Variables

| Variable | Default | Description |
|----------|---------|-------------|
| `PORT` | 3880 | Server port |
| `TZ` | Europe/Madrid | Timezone |
| `MOCK_SERVER_HTTPS_PORT` | - | Turn on the HTTPS listener on this port. Certificates live in `data/certs`. See [HTTPS](docs/https.md) |
| `MOCK_SERVER_MOCKS_DIR` | - | Folder of YAML/JSON route files the server keeps its routes in step with. See [Mocks folder](docs/mocks-dir.md) |
| `MOCK_SERVER_MOCKS_POLL_SECONDS` | 5 | How often the mocks folder is checked for changes, besides file watching. `0` turns it off |
| `MOCK_SERVER_SESSION_TTL_MINUTES` | 60 | How long a session with no traffic keeps its counters, overrides and store |
| `MOCK_SERVER_WAIT_TIMEOUT_MS` | 0 (no limit) | How long active wait holds a request before releasing it on its own, for routes that do not set their own limit |
| `MOCK_SERVER_LOG_ENABLED` | true | Set to `false` to stop recording traffic |
| `MOCK_SERVER_LOG_MAX_ROWS` | 50000 | Oldest entries are pruned past this |
| `MOCK_SERVER_TRACE_STEPS` | true | Set to `false` to record only the summary line per request |
| `MOCK_SERVER_UPDATE_CHECK` | true | Set to `false` to never contact the registry |
| `MOCK_SERVER_UPDATE_CHECK_HOURS` | 6 | How long the registry answer is cached |
| `MOCK_SERVER_IMAGE` | mateof/mock-server | Image to check for newer versions |
| `MOCK_SERVER_DATA_DIR` | `code/data` | Where the database, uploads and auto-import folder live |
| `MOCK_SERVER_API_AUTH` | open | Set to `required` to demand a Bearer token on every `/api/v1` call |
| `MOCK_SERVER_API_TOKEN` | - | A fixed API token, for a CI with no panel to click on |
| `MOCK_SERVER_HOST` | all interfaces | Interface to listen on. `127.0.0.1` keeps the server to this machine |
| `MOCK_SERVER_ACCESS_KEY` | - | Other machines need this key to reach the panel, `/api`, `/api/v1` and `/mcp`. The mocks stay open, and this machine never needs it. See [Access from other machines](#access-from-other-machines) |
| `MOCK_SERVER_UPDATE_URL` | the GHCR package page | Where the "new version available" notice links to |

### Testing

| Command | What it runs |
|---------|--------------|
| `npm test` | Unit and integration tests (Jest) |
| `npm run test:e2e` | Browser smoke tests (Playwright, Chromium) |
| `npm run test:all` | Both |

Browser tests run the server against their own data directory, so they never touch your database. See [Testing Documentation](docs/testing.md) for details.

### Data Persistence

The application stores data in the `data/` directory:
- `database.db` - SQLite database with route configurations
- `uploads/` - Uploaded files for file-type responses

When using Docker, mount a volume to persist data:
```yaml
volumes:
  - /path/to/your/data:/app/data
```

## API Reference

There are two HTTP surfaces, and they are not the same thing:

- **`/api/v1`** is the public API: versioned, documented and meant to be called
  from your own scripts and pipelines. Browse it with "Try it out" at
  **`/api-docs`**, get the contract at `/api/v1/openapi.json`, and read
  [HTTP API Documentation](docs/api.md) for the guide.
- **`/api/...`** is what the panel itself calls. It is listed below because it
  has been there from the start, but it follows the screen and can change with
  it. New integrations belong on `/api/v1`.

### HTTP API (v1)

| Method | Endpoint | Description |
|--------|----------|-------------|
| GET | `/api/v1/server` | Version, route counts, active environment and matching rules |
| GET/POST | `/api/v1/routes` | List or create routes |
| GET/PATCH/DELETE | `/api/v1/routes/:id` | Read, change some fields, or delete |
| POST | `/api/v1/routes/activate` | Turn on what the selector matches (`exclusive` turns the competitors off) |
| POST | `/api/v1/routes/deactivate` | Turn off what the selector matches |
| PUT | `/api/v1/routes/:id/sequence` | Stateful scenario: answer by call number |
| PUT | `/api/v1/routes/:id/faults` | Latency and fault injection |
| POST | `/api/v1/routes/try` | Call a route through the server and see what it answers |
| POST | `/api/v1/verify/calls` | Assert what was called, and how many times |
| GET | `/api/v1/logs`, `/api/v1/logs/stats`, `/api/v1/logs/traces/:id` | What arrived and what was answered |
| GET/PUT | `/api/v1/environments/:name` | Environments and their variables, by name |
| GET | `/api/v1/openapi.json` | The full contract (60 operations) |

### Panel endpoints

### Route Management

| Method | Endpoint | Description |
|--------|----------|-------------|
| GET | `/api/routes` | Get all configured routes |
| POST | `/api/create` | Create a new route |
| PUT | `/api/update/:id` | Update an existing route |
| DELETE | `/api/delete/:id` | Delete a route |
| PUT | `/api/toggle-active/:id` | Enable/disable a route |
| PUT | `/api/toggle-wait/:id` | Enable/disable wait mode |

### Order Management

| Method | Endpoint | Description |
|--------|----------|-------------|
| PUT | `/api/update-order/:id` | Update route priority |
| PUT | `/api/move-up/:id` | Move route up in priority |
| PUT | `/api/move-down/:id` | Move route down in priority |
| PUT | `/api/reorder` | Batch reorder routes |
| POST | `/api/normalize-order` | Reset order to sequential values |

### GraphQL

| Method | Endpoint | Description |
|--------|----------|-------------|
| GET | `/api/graphql-operations/:routeId` | Get GraphQL operations for a route |
| PUT | `/api/graphql-operations/:routeId` | Save GraphQL operations |
| POST | `/api/graphql-schema/import` | Import schema from remote endpoint |
| GET | `/api/graphql-schema/:routeId` | Get stored introspection schema |
| PUT | `/api/graphql-schema/:routeId` | Save/update introspection schema |
| GET | `/api/graphql-proxy-url/:routeId` | Get proxy URL for a GraphQL route |
| PUT | `/api/graphql-proxy-url/:routeId` | Save/update proxy URL |

### WebSocket

| Method | Endpoint | Description |
|--------|----------|-------------|
| GET | `/api/ws-messages/:routeId` | Get WebSocket messages for a route |
| PUT | `/api/ws-messages/:routeId` | Save WebSocket messages |
| GET | `/api/ws-clients` | Get connected WebSocket clients |
| POST | `/api/ws-clients/send` | Send message to specific clients |
| POST | `/api/ws-clients/disconnect` | Disconnect a client |

### Utilities

| Method | Endpoint | Description |
|--------|----------|-------------|
| POST | `/api/initTask` | Trigger a waiting request |
| POST | `/api/validateRegex` | Validate regex patterns |
| GET | `/api/version` | Running version and whether a newer one is published |
| POST | `/api/validateScript` | Validate (and optionally dry-run) a proxy transform script |
| GET | `/api/script-api-reference` | List the `ms.*` calls available to scripts |

### MCP

| Method | Endpoint | Description |
|--------|----------|-------------|
| GET | `/api/logs` | Query the log (range, level, type, method, status, text, duration) |
| GET | `/api/logs/stats` | Totals, top status codes and the histogram |
| GET | `/api/logs/trace/:traceId` | The full ordered walkthrough of one request |
| DELETE | `/api/logs` | Clear the log, entirely or just what the filters match |

### MCP

| Method | Endpoint | Description |
|--------|----------|-------------|
| POST | `/mcp` | MCP endpoint (Streamable HTTP, `Authorization: Bearer <token>`) |
| GET | `/api/mcp/tokens` | List MCP connections |
| POST | `/api/mcp/tokens` | Create a connection and return its token |
| DELETE | `/api/mcp/tokens/:id` | Revoke a connection |

## Usage Examples

### Creating a Simple JSON Mock

1. Click "Nueva Ruta" (New Route)
2. Select HTTP method (e.g., GET)
3. Enter route path (e.g., `/api/users`)
4. Select response type: JSON
5. Enter response body:
   ```json
   {
     "users": [
       {"id": 1, "name": "John"},
       {"id": 2, "name": "Jane"}
     ]
   }
   ```
6. Set status code (e.g., 200)
7. Save

### Creating a Proxy Route

1. Click "Nueva Ruta"
2. Select HTTP method: ANY
3. Enter route path (e.g., `/api/external`)
4. Select response type: Proxy
5. Enter target URL: `https://api.example.com`
6. Save

### Using Regex Routes

1. Enable "Regex" checkbox
2. Enter pattern: `/api/users/\d+`
3. This will match `/api/users/1`, `/api/users/123`, etc.

### Testing with Wait Mode

1. Enable "Espera Activa" (Active Wait) on a route
2. Send a request to that route
3. Request will be blocked and appear in pending list
4. Click "Pendientes" to see waiting requests
5. Click trigger button to release with default or custom response

### Creating a GraphQL Mock

1. Click "Nueva Ruta" (New Route)
2. Select HTTP method: POST
3. Enter route path: `/graphql`
4. Select response type: GraphQL
5. Click **Import Schema** and enter a GraphQL endpoint URL (e.g., `https://rickandmortyapi.com/graphql`)
6. Operations are auto-generated with mock values — edit responses as needed
7. Optionally set individual operations to **Proxy** mode to forward to the real API
8. Save
9. Click the test button (paper plane icon) to open GraphiQL IDE and test queries

For a detailed walkthrough, see [GraphQL Documentation](docs/graphql.md).

### Creating a WebSocket Mock

1. Click "Nueva Ruta" (New Route)
2. Enter route path: `/ws/notifications`
3. Select response type: WebSocket
4. Add message handlers:
   - **On Connect**: `{"type": "welcome", "message": "Connected!"}`
   - **On Message** (pattern: `ping`): `pong`
   - **Periodic** (interval: 5000ms): `{"type": "heartbeat"}`
5. Save
6. Connect from your client:
   ```javascript
   const ws = new WebSocket('ws://localhost:3880/ws/notifications');
   ws.onmessage = (e) => console.log(e.data);
   ```
7. Use **Tools** > **WebSocket Clients** to monitor connections and send manual messages

For a detailed walkthrough, see [WebSocket Documentation](docs/websocket.md).

### Conditional Responses

Conditional responses allow you to return different responses based on request properties (headers, body, query params, etc.). Conditions are evaluated in order - the first matching condition wins.

#### Setting Up Conditional Responses

1. Create or edit a route
2. Expand the "Conditional Responses" section
3. Click "Add" to create a new condition
4. Enter a criteria expression (JavaScript)
5. Optionally override: status code, response type, and response body
6. Drag conditions to reorder priority
7. Save the route

#### Available Variables

| Variable | Description | Example |
|----------|-------------|---------|
| `headers` | Request headers object | `headers['x-api-key']` |
| `body` | Parsed request body | `body.userId` |
| `query` | Query parameters | `query.debug` |
| `path` | URL path | `path` |
| `params` | Captured regex groups | `params['$1']` |
| `method` | HTTP method (lowercase) | `method === 'post'` |

#### Available Helper Functions

| Function | Description | Example |
|----------|-------------|---------|
| `includes(arr, val)` | Check if array/string contains value | `includes(headers['accept'], 'json')` |
| `startsWith(str, prefix)` | Check string prefix | `startsWith(path, '/api')` |
| `endsWith(str, suffix)` | Check string suffix | `endsWith(path, '/list')` |
| `match(str, regex)` | Test regex pattern | `match(path, '/users/\\d+')` |
| `hasKey(obj, key)` | Check if object has key | `hasKey(body, 'email')` |
| `isEmpty(val)` | Check if value is empty | `isEmpty(body.name)` |
| `isNotEmpty(val)` | Check if value is not empty | `isNotEmpty(query.filter)` |
| `equals(a, b)` | Strict equality | `equals(body.type, 'admin')` |
| `isNumber(val)` | Check if number | `isNumber(body.age)` |
| `isString(val)` | Check if string | `isString(body.name)` |
| `isArray(val)` | Check if array | `isArray(body.items)` |
| `length(val)` | Get length | `length(body.items) > 0` |
| `toNumber(val)` | Convert to number | `toNumber(query.page) > 1` |
| `toLowerCase(val)` | Convert to lowercase | `toLowerCase(headers['x-env']) === 'prod'` |

#### Criteria Expression Examples

```javascript
// Check header value
headers['x-api-key'] === 'premium'

// Check if header exists
hasKey(headers, 'authorization')

// Check body property
body.userId > 1000

// Check query parameter
query.debug === 'true'

// Check HTTP method
method === 'post'

// Combined conditions with AND
headers['x-api-key'] && body.type === 'admin'

// Combined conditions with OR
body.env === 'test' || query.mock === 'true'

// Using helper functions
hasKey(body, 'email') && isNotEmpty(body.email)

// Regex match on path
match(path, '/users/\\d+')

// Check if header contains value
includes(headers['content-type'], 'json')

// Check array length
isArray(body.items) && length(body.items) > 0

// Check numeric comparison
toNumber(body.amount) >= 100

// Complex condition
headers['x-env'] === 'staging' && hasKey(body, 'testMode') && body.testMode === true
```

#### Use Case Example

For an endpoint `/api/users`, you might want:

1. **Condition 1** - Premium users: `headers['x-subscription'] === 'premium'`
   - Return: Full user data with extra fields

2. **Condition 2** - Error simulation: `query.simulate === 'error'`
   - Return: 500 status with error message

3. **Condition 3** - Empty results: `query.filter === 'none'`
   - Return: Empty array `[]`

4. **Default** - Standard response for all other requests

## License

This project is licensed under the GNU General Public License v3.0 - see the [LICENSE](LICENSE) file for details.

## Contributing

This is a private project. Please contact the maintainers for contribution guidelines.
