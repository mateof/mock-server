const fs = require('fs');
const os = require('os');
const path = require('path');
const https = require('https');
const crypto = require('crypto');
const net = require('net');

const DATOS = fs.mkdtempSync(path.join(os.tmpdir(), 'mock-server-https-'));
process.env.MOCK_SERVER_DATA_DIR = DATOS;
delete process.env.MOCK_SERVER_HTTPS_PORT;

const servicio = require('../../services/https.service');

const certs = (nombre) => fs.readFileSync(path.join(DATOS, 'certs', nombre), 'utf8');

function puertoLibre() {
    return new Promise((resolve) => {
        const s = net.createServer().listen(0, '127.0.0.1', () => {
            const { port } = s.address();
            s.close(() => resolve(port));
        });
    });
}

function pedir(port, ca) {
    return new Promise((resolve, reject) => {
        const req = https.get({ host: '127.0.0.1', port, path: '/', ca, servername: 'localhost', agent: false }, (res) => {
            const fingerprint = res.socket.getPeerCertificate().fingerprint256;
            res.resume();
            resolve({ status: res.statusCode, fingerprint });
        });
        req.on('error', reject);
    });
}

describe('https.service: CA local y certificados', () => {
    afterAll(() => servicio.stopServer());

    test('sin CA no deja emitir, y lo explica', () => {
        expect(() => servicio.issue({})).toThrow(/Create the local CA first/);
        expect(servicio.status().warnings).toContain('no_ca');
    });

    test('el certificado emitido lo valida la CA, con lo que exige iOS: serverAuth, SAN y como mucho 825 días', () => {
        servicio.createCa({ name: 'CA de prueba' });
        const estado = servicio.issue({ hosts: ['localhost', '127.0.0.1', 'mocks.test'] });
        const ca = new crypto.X509Certificate(certs('ca.crt'));
        const hoja = new crypto.X509Certificate(certs('server.crt'));
        expect(hoja.verify(ca.publicKey)).toBe(true);
        expect(hoja.checkIssued(ca)).toBe(true);
        expect(hoja.keyUsage).toContain('1.3.6.1.5.5.7.3.1');
        expect(hoja.subjectAltName).toBe('DNS:localhost, IP Address:127.0.0.1, DNS:mocks.test');
        expect(estado.certificate).toMatchObject({ source: 'issued', names: ['localhost', '127.0.0.1', 'mocks.test'] });
        expect(estado.certificate.days_left).toBeLessThanOrEqual(825);
        expect(ca.ca).toBe(true);
    });

    test('las claves se guardan legibles solo por su dueño', () => {
        if (process.platform === 'win32') return;
        expect(fs.statSync(path.join(DATOS, 'certs', 'ca.key')).mode & 0o777).toBe(0o600);
        expect(fs.statSync(path.join(DATOS, 'certs', 'server.key')).mode & 0o777).toBe(0o600);
    });

    test('no machaca la CA sin pedirlo, porque obligaría a confiar de nuevo en cada dispositivo', () => {
        expect(() => servicio.createCa({})).toThrow(/already a local CA/);
    });

    test('rechaza nombres que no son un host ni una IP', () => {
        expect(() => servicio.issue({ hosts: ['bien.test', 'mal nombre'] })).toThrow(/"mal nombre" is not a host name/);
    });

    test('avisa de las direcciones de este equipo que el certificado no cubre', () => {
        const red = Object.values(os.networkInterfaces()).flat().some((i) => i && !i.internal && (i.family === 'IPv4' || i.family === 4));
        const avisos = servicio.status().warnings;
        if (red) expect(avisos.some((a) => a.startsWith('missing_addresses:'))).toBe(true);
        expect(servicio.issue({}).warnings.some((a) => a.startsWith('missing_addresses:'))).toBe(false);
    });

    test('las descargas para confiar en la CA salen en el formato de cada sistema, y la clave de la CA no se ofrece', () => {
        const der = servicio.download('ca.cer').content;
        expect(new crypto.X509Certificate(der).fingerprint256).toBe(new crypto.X509Certificate(certs('ca.crt')).fingerprint256);
        const perfil = servicio.download('ca.mobileconfig').content;
        expect(perfil).toContain('com.apple.security.root');
        expect(perfil).toContain(der.toString('base64'));
        expect(servicio.download('fullchain.pem').content.match(/BEGIN CERTIFICATE/g)).toHaveLength(2);
        expect(() => servicio.download('ca.key')).toThrow(/Unknown download/);
    });

    test('un .p12 descargado se puede volver a instalar con su contraseña, y con otra no', () => {
        const p12 = servicio.download('bundle.p12', { password: 'secreta' }).content.toString('base64');
        const antes = servicio.status().certificate.sha256;
        expect(() => servicio.uploadCustom({ pfx: p12, password: 'mala' })).toThrow(/wrong password/);
        const estado = servicio.uploadCustom({ pfx: p12, password: 'secreta' });
        expect(estado.certificate).toMatchObject({ source: 'custom', sha256: antes });
    });

    test('rechaza una clave que no es la del certificado', () => {
        const otra = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey.export({ type: 'pkcs8', format: 'pem' });
        expect(() => servicio.uploadCustom({ cert: certs('server.crt'), key: otra })).toThrow(/does not belong to the certificate/);
    });

    test('sirve HTTPS de verdad y cambia de certificado sin reiniciar', async () => {
        const port = await puertoLibre();
        const app = (req, res) => res.end('ok');
        await servicio.start({ app, host: '127.0.0.1' });
        const estado = await servicio.configure({ enabled: true, port });
        expect(estado.listening).toBe(true);
        const ca = certs('ca.crt');

        const primero = await pedir(port, ca);
        expect(primero.status).toBe(200);

        servicio.issue({ hosts: ['localhost', '127.0.0.1'] });
        const segundo = await pedir(port, ca);
        expect(segundo.fingerprint).not.toBe(primero.fingerprint);

        await expect(pedir(port, undefined)).rejects.toThrow(/self[- ]signed|unable to verify|certificate/i);
        await servicio.configure({ enabled: false });
        expect(servicio.status().listening).toBe(false);
    });

    test('borrar el certificado para el servidor HTTPS y lo dice', async () => {
        const estado = servicio.deleteCertificate();
        expect(estado.certificate).toBeNull();
        expect(estado.warnings).toContain('no_certificate');
    });
});
