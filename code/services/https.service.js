const fs = require('fs');
const os = require('os');
const path = require('path');
const https = require('https');
const crypto = require('crypto');
const forge = require('node-forge');
const { DATA_DIR } = require('./paths');

const CA_DAYS = 3650;
const LEAF_DAYS = 825;
const RENEW_BEFORE_DAYS = 30;
const DEFAULT_PORT = 3443;

const state = { server: null, app: null, host: undefined, onServer: null, listeningPort: null, error: null };

class HttpsError extends Error {
    constructor(message) {
        super(message);
        this.validation = true;
    }
}

function dir() {
    return path.join(DATA_DIR, 'certs');
}

function file(name) {
    return path.join(dir(), name);
}

function read(name) {
    try {
        return fs.readFileSync(file(name), 'utf8');
    } catch {
        return null;
    }
}

function write(name, content, secret = false) {
    fs.mkdirSync(dir(), { recursive: true, mode: 0o700 });
    fs.writeFileSync(file(name), content, { mode: secret ? 0o600 : 0o644 });
    if (secret) fs.chmodSync(file(name), 0o600);
}

function remove(...names) {
    for (const name of names) fs.rmSync(file(name), { force: true });
}

function settings() {
    const stored = (() => {
        try {
            return JSON.parse(read('settings.json') || '{}');
        } catch {
            return {};
        }
    })();
    const envPort = parseInt(process.env.MOCK_SERVER_HTTPS_PORT, 10);
    const fromEnv = Number.isInteger(envPort) && envPort > 0;
    return {
        enabled: fromEnv ? true : Boolean(stored.enabled),
        port: fromEnv ? envPort : Number.isInteger(stored.port) && stored.port > 0 ? stored.port : DEFAULT_PORT,
        managed_by_env: fromEnv
    };
}

function saveSettings(changes) {
    const current = settings();
    if (current.managed_by_env) throw new HttpsError('HTTPS is set by MOCK_SERVER_HTTPS_PORT; change that variable instead');
    const next = { enabled: changes.enabled !== undefined ? Boolean(changes.enabled) : current.enabled, port: changes.port !== undefined ? Number(changes.port) : current.port };
    if (!Number.isInteger(next.port) || next.port < 1 || next.port > 65535) throw new HttpsError('port must be between 1 and 65535');
    write('settings.json', `${JSON.stringify(next, null, 2)}\n`);
    return next;
}

function lanAddresses() {
    return Object.values(os.networkInterfaces())
        .flat()
        .filter((i) => i && !i.internal && (i.family === 'IPv4' || i.family === 4))
        .map((i) => i.address);
}

function isIp(value) {
    return /^\d{1,3}(\.\d{1,3}){3}$/.test(value) || value.includes(':');
}

function isHostName(value) {
    return /^(\*\.)?[a-z0-9-]+(\.[a-z0-9-]+)*$/i.test(value);
}

function defaultHosts() {
    const name = os.hostname();
    return Array.from(new Set(['localhost', '127.0.0.1', '::1', name, `${name}.local`, ...lanAddresses()]
        .filter((h) => h && (isIp(h) || isHostName(h)))));
}

function serial() {
    return `01${crypto.randomBytes(15).toString('hex')}`;
}

function keyPair() {
    return forge.pki.rsa.generateKeyPair({ bits: 2048, e: 0x10001 });
}

function addDays(date, days) {
    const out = new Date(date);
    out.setDate(out.getDate() + days);
    return out;
}

function createCa({ name, days = CA_DAYS, replace = false } = {}) {
    if (read('ca.crt') && !replace) throw new HttpsError('There is already a local CA. Pass replace to make a new one: devices that trust the current one will have to trust the new one');
    const keys = keyPair();
    const cert = forge.pki.createCertificate();
    cert.publicKey = keys.publicKey;
    cert.serialNumber = serial();
    cert.validity.notBefore = addDays(new Date(), -1);
    cert.validity.notAfter = addDays(new Date(), Math.min(Number(days) || CA_DAYS, 3650 * 2));
    const subject = [{ name: 'commonName', value: String(name || `Mock Server local CA (${os.hostname()})`).slice(0, 64) }, { name: 'organizationName', value: 'Mock Server' }];
    cert.setSubject(subject);
    cert.setIssuer(subject);
    cert.setExtensions([
        { name: 'basicConstraints', cA: true, critical: true },
        { name: 'keyUsage', keyCertSign: true, cRLSign: true, digitalSignature: true, critical: true },
        { name: 'subjectKeyIdentifier' }
    ]);
    cert.sign(keys.privateKey, forge.md.sha256.create());
    write('ca.crt', forge.pki.certificateToPem(cert));
    write('ca.key', forge.pki.privateKeyToPem(keys.privateKey), true);
    return status();
}

function normalizeHosts(hosts) {
    const list = (Array.isArray(hosts) && hosts.length ? hosts : defaultHosts())
        .map((h) => String(h).trim().replace(/^\[|\]$/g, ''))
        .filter(Boolean);
    for (const host of list) {
        if (!isIp(host) && !isHostName(host)) throw new HttpsError(`"${host}" is not a host name or an IP address`);
    }
    return Array.from(new Set(list));
}

function issue({ hosts, days = LEAF_DAYS } = {}) {
    const caPem = read('ca.crt');
    const caKeyPem = read('ca.key');
    if (!caPem || !caKeyPem) throw new HttpsError('Create the local CA first: the certificate is signed with it');
    const ca = forge.pki.certificateFromPem(caPem);
    const caKey = forge.pki.privateKeyFromPem(caKeyPem);
    const names = normalizeHosts(hosts);
    const keys = keyPair();
    const cert = forge.pki.createCertificate();
    cert.publicKey = keys.publicKey;
    cert.serialNumber = serial();
    cert.validity.notBefore = addDays(new Date(), -1);
    cert.validity.notAfter = addDays(new Date(), Math.min(Number(days) || LEAF_DAYS, LEAF_DAYS));
    cert.setSubject([{ name: 'commonName', value: names.find((h) => !isIp(h)) || names[0] }]);
    cert.setIssuer(ca.subject.attributes);
    cert.setExtensions([
        { name: 'basicConstraints', cA: false },
        { name: 'keyUsage', digitalSignature: true, keyEncipherment: true, critical: true },
        { name: 'extKeyUsage', serverAuth: true },
        { name: 'subjectAltName', altNames: names.map((h) => (isIp(h) ? { type: 7, ip: h } : { type: 2, value: h })) },
        { name: 'subjectKeyIdentifier' },
        { name: 'authorityKeyIdentifier', keyIdentifier: ca.generateSubjectKeyIdentifier().getBytes() }
    ]);
    cert.sign(caKey, forge.md.sha256.create());
    write('server.crt', forge.pki.certificateToPem(cert));
    write('server.key', forge.pki.privateKeyToPem(keys.privateKey), true);
    write('source', 'issued');
    reloadContext();
    return status();
}

function pemBlocks(text) {
    return String(text || '').match(/-----BEGIN CERTIFICATE-----[\s\S]+?-----END CERTIFICATE-----/g) || [];
}

function uploadCustom({ cert, key, pfx, password = '' } = {}) {
    let certPems;
    let keyPem;
    if (pfx) {
        try {
            const der = forge.util.decode64(String(pfx).replace(/^data:[^,]+,/, ''));
            const p12 = forge.pkcs12.pkcs12FromAsn1(forge.asn1.fromDer(der), String(password));
            const keyBag = (p12.getBags({ bagType: forge.pki.oids.pkcs8ShroudedKeyBag })[forge.pki.oids.pkcs8ShroudedKeyBag] || [])[0]
                || (p12.getBags({ bagType: forge.pki.oids.keyBag })[forge.pki.oids.keyBag] || [])[0];
            const certBags = p12.getBags({ bagType: forge.pki.oids.certBag })[forge.pki.oids.certBag] || [];
            if (!keyBag || !certBags.length) throw new Error('it has no key and certificate');
            keyPem = forge.pki.privateKeyToPem(keyBag.key);
            certPems = certBags.map((b) => forge.pki.certificateToPem(b.cert));
        } catch (e) {
            throw new HttpsError(`Could not read the PKCS#12 file (wrong password?): ${e.message}`);
        }
    } else {
        certPems = pemBlocks(cert);
        keyPem = key;
    }
    if (!certPems.length) throw new HttpsError('No certificate found: paste it in PEM (-----BEGIN CERTIFICATE-----)');
    if (!keyPem || !/PRIVATE KEY-----/.test(keyPem)) throw new HttpsError('No private key found: paste it in PEM (-----BEGIN ... PRIVATE KEY-----)');
    let leaf;
    try {
        leaf = new crypto.X509Certificate(certPems[0]);
        const privateKey = crypto.createPrivateKey(keyPem);
        if (!leaf.checkPrivateKey(privateKey)) throw new HttpsError('The private key does not belong to the certificate');
    } catch (e) {
        if (e instanceof HttpsError) throw e;
        throw new HttpsError(`The certificate or the key could not be read: ${e.message}`);
    }
    const leafPem = certPems[0];
    const chain = certPems.slice(1).join('\n');
    write('server.crt', [leafPem, chain].filter(Boolean).join('\n'));
    write('server.key', crypto.createPrivateKey(keyPem).export({ type: 'pkcs8', format: 'pem' }), true);
    write('source', 'custom');
    reloadContext();
    return status();
}

function deleteCertificate() {
    remove('server.crt', 'server.key', 'source');
    stopServer();
    return status();
}

function deleteCa() {
    remove('ca.crt', 'ca.key');
    return status();
}

function describe(pem) {
    if (!pem) return null;
    try {
        const x = new crypto.X509Certificate(pem);
        const now = Date.now();
        const notAfter = new Date(x.validTo);
        return {
            subject: x.subject.replace(/\n/g, ', '),
            issuer: x.issuer.replace(/\n/g, ', '),
            names: (x.subjectAltName || '').split(', ').filter(Boolean).map((n) => n.replace(/^(DNS|IP Address):/, '')),
            valid_from: new Date(x.validFrom).toISOString(),
            valid_to: notAfter.toISOString(),
            expired: notAfter.getTime() < now,
            days_left: Math.floor((notAfter.getTime() - now) / 86400000),
            sha256: x.fingerprint256,
            self_signed: x.issuer === x.subject
        };
    } catch (e) {
        return { error: e.message };
    }
}

function warnings(ca, cert, source) {
    const out = [];
    if (!cert) out.push(ca ? 'no_certificate' : 'no_ca');
    if (cert && cert.expired) out.push('expired');
    else if (cert && cert.days_left < RENEW_BEFORE_DAYS) out.push('expires_soon');
    if (cert && !cert.error) {
        const missing = lanAddresses().filter((ip) => !cert.names.includes(ip));
        if (missing.length) out.push(`missing_addresses:${missing.join(',')}`);
    }
    if (source === 'issued' && !ca) out.push('ca_deleted');
    return out;
}

function status() {
    const conf = settings();
    const ca = describe(read('ca.crt'));
    const cert = describe(read('server.crt'));
    const source = cert ? (read('source') || 'custom').trim() : null;
    return {
        enabled: conf.enabled,
        port: conf.port,
        managed_by_env: conf.managed_by_env,
        listening: state.listeningPort !== null,
        listening_port: state.listeningPort,
        error: state.error,
        urls: state.listeningPort ? ['localhost', ...lanAddresses()].map((h) => `https://${h}:${state.listeningPort}`) : [],
        ca,
        certificate: cert ? { ...cert, source } : null,
        suggested_hosts: defaultHosts(),
        warnings: warnings(ca, cert, source)
    };
}

function credentials() {
    const cert = read('server.crt');
    const key = read('server.key');
    return cert && key ? { cert, key } : null;
}

function reloadContext() {
    const creds = credentials();
    if (state.server && creds) {
        state.server.setSecureContext(creds);
        return;
    }
    if (!state.server && state.app) startServer();
}

function stopServer() {
    if (state.server) {
        state.server.close();
        state.server.closeAllConnections?.();
    }
    state.server = null;
    state.listeningPort = null;
}

function startServer() {
    const conf = settings();
    if (!conf.enabled || !state.app) return status();
    const creds = credentials();
    if (!creds) {
        state.error = 'HTTPS is on but there is no certificate yet';
        return status();
    }
    stopServer();
    state.error = null;
    const server = https.createServer(creds, state.app);
    server.on('error', (e) => {
        state.error = e.code === 'EADDRINUSE' ? `Port ${conf.port} is already in use` : e.message;
        state.listeningPort = null;
        state.server = null;
        console.error(`[HTTPS] ${state.error}`);
    });
    server.listen(conf.port, state.host, () => {
        state.listeningPort = server.address().port;
        console.log(`[HTTPS] Escuchando en https://localhost:${state.listeningPort}`);
    });
    state.server = server;
    if (state.onServer) state.onServer(server);
    return status();
}

function maybeRenew() {
    const cert = describe(read('server.crt'));
    if (!cert || cert.error || (read('source') || '').trim() !== 'issued' || !read('ca.key')) return;
    if (cert.days_left < RENEW_BEFORE_DAYS) {
        console.log('[HTTPS] El certificado caduca pronto: se renueva con la CA local');
        issue({ hosts: cert.names });
    }
}

async function start({ app, host, onServer }) {
    Object.assign(state, { app, host, onServer });
    maybeRenew();
    return startServer();
}

async function configure({ enabled, port }) {
    saveSettings({ enabled, port });
    const conf = settings();
    if (!conf.enabled) stopServer();
    else startServer();
    await new Promise((r) => setTimeout(r, 150));
    return status();
}

function mobileconfig(caPem) {
    const der = Buffer.from(forge.asn1.toDer(forge.pki.certificateToAsn1(forge.pki.certificateFromPem(caPem))).getBytes(), 'binary');
    const uuid = () => crypto.randomUUID().toUpperCase();
    return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>PayloadContent</key>
  <array>
    <dict>
      <key>PayloadCertificateFileName</key><string>mock-server-ca.cer</string>
      <key>PayloadContent</key><data>${der.toString('base64')}</data>
      <key>PayloadDisplayName</key><string>Mock Server local CA</string>
      <key>PayloadIdentifier</key><string>es.mateof.mockserver.ca.${uuid()}</string>
      <key>PayloadType</key><string>com.apple.security.root</string>
      <key>PayloadUUID</key><string>${uuid()}</string>
      <key>PayloadVersion</key><integer>1</integer>
    </dict>
  </array>
  <key>PayloadDisplayName</key><string>Mock Server local CA</string>
  <key>PayloadIdentifier</key><string>es.mateof.mockserver.${uuid()}</string>
  <key>PayloadType</key><string>Configuration</string>
  <key>PayloadUUID</key><string>${uuid()}</string>
  <key>PayloadVersion</key><integer>1</integer>
</dict>
</plist>
`;
}

const DOWNLOADS = {
    'ca.pem': () => ({ content: read('ca.crt'), type: 'application/x-pem-file', what: 'local CA' }),
    'ca.cer': () => {
        const pem = read('ca.crt');
        return { content: pem && Buffer.from(forge.asn1.toDer(forge.pki.certificateToAsn1(forge.pki.certificateFromPem(pem))).getBytes(), 'binary'), type: 'application/pkix-cert', what: 'local CA' };
    },
    'ca.mobileconfig': () => {
        const pem = read('ca.crt');
        return { content: pem && mobileconfig(pem), type: 'application/x-apple-aspen-config', what: 'local CA' };
    },
    'certificate.pem': () => ({ content: pemBlocks(read('server.crt'))[0] || null, type: 'application/x-pem-file', what: 'certificate' }),
    'fullchain.pem': () => {
        const chain = read('server.crt');
        const ca = (read('source') || '').trim() === 'issued' ? read('ca.crt') : null;
        return { content: chain && [chain.trim(), ca && ca.trim()].filter(Boolean).join('\n') + '\n', type: 'application/x-pem-file', what: 'certificate' };
    },
    'key.pem': () => ({ content: read('server.key'), type: 'application/x-pem-file', what: 'certificate key' }),
    'bundle.p12': (password = '') => {
        const creds = credentials();
        if (!creds) return { content: null, what: 'certificate' };
        const certs = pemBlocks(creds.cert).map((p) => forge.pki.certificateFromPem(p));
        const ca = read('ca.crt');
        if ((read('source') || '').trim() === 'issued' && ca) certs.push(forge.pki.certificateFromPem(ca));
        const p12 = forge.pkcs12.toPkcs12Asn1(forge.pki.privateKeyFromPem(creds.key), certs, String(password), { algorithm: '3des', friendlyName: 'Mock Server' });
        return { content: Buffer.from(forge.asn1.toDer(p12).getBytes(), 'binary'), type: 'application/x-pkcs12', what: 'certificate' };
    }
};

function download(name, { password } = {}) {
    const make = DOWNLOADS[name];
    if (!make) throw new HttpsError(`Unknown download "${name}". Available: ${Object.keys(DOWNLOADS).join(', ')}`);
    const result = make(password);
    if (!result.content) {
        const error = new Error(`There is no ${result.what} to download yet`);
        error.code = 'not_found';
        throw error;
    }
    return { filename: `mock-server-${name}`, type: result.type, content: result.content };
}

module.exports = {
    DOWNLOADS: Object.keys(DOWNLOADS),
    HttpsError,
    configure,
    createCa,
    deleteCa,
    deleteCertificate,
    download,
    issue,
    start,
    status,
    stopServer,
    uploadCustom
};
