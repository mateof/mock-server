# HTTPS and certificates

Some clients will not talk plain HTTP: iOS apps (App Transport Security), anything that sets `Secure` cookies, service workers, and the browser clipboard on a page opened from another machine. Mock Server can listen on a **second port with HTTPS**, next to the HTTP one, with certificates from a **local CA** it creates, the way mkcert does.

## Quick start

1. **Tools → HTTPS and certificates**.
2. **Create the local CA**. Its key stays in the server's data folder (`data/certs`, readable only by the server's user) and is never offered for download.
3. **Issue** the server certificate. By default it covers `localhost`, this machine's name and every address it has on the network; add the domains you will use.
4. Tick **On**, choose the port (3443 by default) and **Save**.
5. Trust the CA once on each device (below). From then on every certificate it issues is valid there, including the next one.

In Docker, set `MOCK_SERVER_HTTPS_PORT` to turn it on from the environment, and publish the port:

```yaml
environment:
  - MOCK_SERVER_HTTPS_PORT=3443
ports:
  - 3880:3880
  - 3443:3443
volumes:
  - ./data:/app/data   # the CA and the certificate live in data/certs
```

The CA and the certificate can also be created over the API before the first start, or by copying your own certificate in.

## Trusting the CA

| Device | Download | Steps |
|--------|----------|-------|
| macOS | `.pem` | Open with Keychain Access, add to *System*, set *Trust* to *Always Trust* |
| Windows | `.cer` | *Install Certificate*, *Local Machine*, *Trusted Root Certification Authorities* |
| iOS / iPadOS | iOS profile | Open in Safari, install in *Settings → General → VPN & Device Management*, then enable it in *Settings → General → About → Certificate Trust Settings* |
| Android | `.cer` | *Settings → Security → Encryption & credentials → Install a certificate → CA certificate*. Apps only trust user CAs if their `network_security_config` allows it |
| Linux | `.pem` | Copy to `/usr/local/share/ca-certificates/` as `.crt`, run `sudo update-ca-certificates` |
| Tools | `.pem` | `curl --cacert`, `NODE_EXTRA_CA_CERTS`, `REQUESTS_CA_BUNDLE` |

## What else the screen does

- **Your own certificate**: paste a PEM certificate (with its chain after it) and key, or pick a `.p12` / `.pfx` with its password. The key is checked against the certificate before it is installed.
- **Downloads** of the server certificate: `certificate.pem`, `fullchain.pem`, `key.pem` and a password-protected `.p12`, to reuse it in another tool. **Copy** puts a PEM or a fingerprint on the clipboard.
- **Warnings**: no CA or no certificate yet, expired or expiring certificate, a CA that was deleted, and, most often, **addresses of this machine the certificate does not cover** (after joining another network), with a button to issue it again.
- Certificates issued by the local CA last 825 days (the most iOS accepts) and are **renewed on their own** at startup when they have less than 30 days left. Issuing or installing a certificate swaps it on the running listener, without dropping connections.
- The panel, the API, the MCP endpoint, mocks, WebSocket routes and the panel's live channel all answer on the HTTPS port too.

## API and MCP

| Method | Endpoint | What it does |
|--------|----------|--------------|
| GET / PUT | `/api/v1/https` | State, or turn it on or off and choose the port |
| POST / DELETE | `/api/v1/https/ca` | Create (`replace` to make a new one) or delete the local CA |
| POST | `/api/v1/https/certificate` | Issue the certificate with the local CA (`hosts`, `days`) |
| PUT / DELETE | `/api/v1/https/certificate` | Install your own (`cert` + `key`, or `pfx` + `password`), or remove it |
| GET | `/api/v1/https/download/{name}` | `ca.pem`, `ca.cer`, `ca.mobileconfig`, `certificate.pem`, `fullchain.pem`, `key.pem`, `bundle.p12` |

MCP tools: `https_status` and `configure_https`.
