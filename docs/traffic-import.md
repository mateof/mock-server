# Importing traffic: HAR, Postman and curl

Writing mocks by hand is slow, and recording needs the proxy in front of the app. Often the traffic is already somewhere else: in the browser's DevTools, in a Postman collection the team keeps, or in a curl command someone pasted in a ticket. **Tools → Import traffic** turns any of the three into mock routes.

| Source | What becomes a route |
|--------|----------------------|
| **HAR** (DevTools *Save all as HAR*, Charles, Proxyman, Insomnia...) | Every method and path, with the **latest** answer seen for it. The query string is dropped |
| **Postman** collection v2.x | Every request with a **saved example**, using a 2xx one when there is one. `:id` and `{{id}}` segments become regex routes, and the leading `{{baseUrl}}` is removed. The folder and request name become the route summary |
| **curl** | The skeleton of one route (method and path), answering what you put in *Mock answer* |

The format is detected from the content; it can also be chosen.

## Options

- **If the route exists**: *update it* with the imported answer (its active state is kept) or *leave it alone*.
- **Tag**: added to every new route, `imported-har`, `imported-postman` or `imported-curl` by default.
- **Activate the routes**: on by default. Turn it off to import them without shadowing anything yet.
- HAR only: **only this host**, **only paths starting with**, and **skip static files** (scripts, styles, images, fonts; on by default). Binary answers are skipped.
- Postman only: **include requests without an example**, which then answer `{}`.

**Preview** shows what would be created and what would be skipped, with the reason, before saving anything.

## API and MCP

```http
POST /api/v1/import/traffic
{ "content": "<HAR JSON or Postman JSON or curl command>", "host": "api.example.com", "dry_run": true }
```

The MCP tool is `import_traffic`, with the same options.
