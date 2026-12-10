const fs = require('fs');
const os = require('os');
const path = require('path');

process.env.MOCK_SERVER_DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'mock-server-contract-'));

const sqlite = require('../../services/sqlite.service');
const contracts = require('../../services/contract.service');

const OPENAPI_30 = `
openapi: 3.0.3
info: { title: Pedidos, version: '1.2' }
servers:
  - url: https://api.example.com/v2
paths:
  /orders:
    get:
      operationId: listOrders
      parameters:
        - name: page
          in: query
          schema: { type: integer, minimum: 1 }
        - $ref: '#/components/parameters/Tenant'
      responses:
        '200':
          description: ok
          content:
            application/json:
              schema:
                type: array
                items: { $ref: '#/components/schemas/Order' }
    post:
      operationId: createOrder
      requestBody:
        $ref: '#/components/requestBodies/NewOrder'
      responses:
        '201':
          description: created
          content:
            application/json:
              schema: { $ref: '#/components/schemas/Order' }
        '4XX':
          $ref: '#/components/responses/Problem'
  /orders/{id}:
    parameters:
      - name: id
        in: path
        required: true
        schema: { type: integer }
    get:
      responses:
        '200':
          description: ok
          content:
            application/json:
              schema: { $ref: '#/components/schemas/Order' }
  /orders/latest:
    get:
      responses:
        '204': { description: nothing }
components:
  parameters:
    Tenant:
      name: x-tenant
      in: header
      required: true
      schema: { type: string }
  requestBodies:
    NewOrder:
      required: true
      content:
        application/json:
          schema:
            type: object
            required: [item, qty]
            additionalProperties: false
            properties:
              item: { type: string }
              qty: { type: integer, minimum: 1 }
              note: { type: string, nullable: true }
  responses:
    Problem:
      description: problem
      content:
        application/json:
          schema:
            type: object
            required: [message]
            properties:
              message: { type: string }
  schemas:
    Order:
      type: object
      required: [id, item, state]
      properties:
        id: { type: integer }
        item: { type: string }
        state: { type: string, enum: [pending, paid] }
        parent: { $ref: '#/components/schemas/Order' }
`;

const OPENAPI_31 = JSON.stringify({
    openapi: '3.1.0',
    info: { title: 'Tres uno', version: '1' },
    paths: {
        '/v31/things': {
            post: {
                requestBody: { required: true, content: { 'application/json': { schema: { type: 'object', required: ['name'], properties: { name: { type: ['string', 'null'] } } } } } },
                responses: { '200': { description: 'ok' } }
            }
        }
    }
});

const SWAGGER_2 = JSON.stringify({
    swagger: '2.0',
    info: { title: 'Viejo', version: '1' },
    basePath: '/legacy',
    paths: {
        '/users': {
            post: {
                parameters: [{ name: 'user', in: 'body', required: true, schema: { type: 'object', required: ['email'], properties: { email: { type: 'string', format: 'email' } } } }],
                responses: { '200': { description: 'ok', schema: { type: 'object', required: ['id'], properties: { id: { type: 'integer' } } } } }
            }
        }
    }
});

const peticion = (method, url, { body, headers = {}, query = {} } = {}) => ({
    method,
    originalUrl: url,
    headers: { ...(body !== undefined ? { 'content-type': 'application/json' } : {}), ...headers },
    query,
    body,
    rawBody: body === undefined ? undefined : Buffer.from(JSON.stringify(body))
});

describe('contract.service: validar contra OpenAPI', () => {
    let pedidos;

    beforeAll(async () => {
        await sqlite.initSql();
        pedidos = await contracts.create({ name: 'Pedidos', content: OPENAPI_30, mode: 'report' });
        await contracts.create({ name: 'Tres uno', content: OPENAPI_31, mode: 'report' });
        await contracts.create({ name: 'Viejo', content: SWAGGER_2, mode: 'enforce' });
    });

    test('toma el prefijo de servers y cuenta las operaciones', () => {
        expect(pedidos).toMatchObject({ base_path: '/v2', operations: 4, format: 'OpenAPI 3.0.3', title: 'Pedidos', version: '1.2' });
    });

    test('una petición correcta no tiene violaciones', () => {
        const check = contracts.checkRequest(peticion('POST', '/v2/orders', { body: { item: 'libro', qty: 2, note: null } }));
        expect(check).toMatchObject({ contract: 'Pedidos', operation: 'POST /orders', operationId: 'createOrder', violations: [] });
    });

    test('señala el cuerpo que el contrato no admite, diciendo dónde y por qué', () => {
        const check = contracts.checkRequest(peticion('POST', '/v2/orders', { body: { item: 'libro', qty: 0, extra: 1 } }));
        const mensajes = check.violations.map((v) => `${v.where}${v.path} ${v.message}`);
        expect(mensajes).toEqual(expect.arrayContaining([
            'body/qty must be >= 1',
            'body must NOT have additional properties (extra)'
        ]));
    });

    test('exige el cuerpo y la cabecera obligatorios, también cuando vienen por $ref', () => {
        expect(contracts.checkRequest(peticion('POST', '/v2/orders')).violations.map((v) => v.message)).toContain('the request body is required');
        expect(contracts.checkRequest(peticion('GET', '/v2/orders')).violations.map((v) => v.message)).toContain('required header parameter "x-tenant" is missing');
    });

    test('convierte los parámetros de query y de path antes de validarlos, porque en la URL todo es texto', () => {
        expect(contracts.checkRequest(peticion('GET', '/v2/orders', { headers: { 'x-tenant': 'a' }, query: { page: '3' } })).violations).toEqual([]);
        expect(contracts.checkRequest(peticion('GET', '/v2/orders', { headers: { 'x-tenant': 'a' }, query: { page: 'x' } })).violations[0].where).toBe('query page');
        expect(contracts.checkRequest(peticion('GET', '/v2/orders/abc')).violations[0].where).toBe('path id');
    });

    test('una ruta literal gana a una con parámetro que también casaría', () => {
        expect(contracts.checkRequest(peticion('GET', '/v2/orders/latest')).operation).toBe('GET /orders/latest');
    });

    test('no se mete con lo que ningún contrato describe', () => {
        expect(contracts.checkRequest(peticion('GET', '/otra/cosa'))).toBeNull();
        expect(contracts.checkRequest(peticion('DELETE', '/v2/orders'))).toBeNull();
    });

    test('valida la respuesta resolviendo esquemas recursivos y respuestas por $ref', () => {
        const check = contracts.checkRequest(peticion('POST', '/v2/orders', { body: { item: 'a', qty: 1 } }));
        expect(contracts.checkResponse(check, { status: 201, body: JSON.stringify({ id: 1, item: 'a', state: 'pending', parent: { id: 0, item: 'b', state: 'paid' } }) })).toEqual([]);
        expect(contracts.checkResponse(check, { status: 201, body: '{"id":1,"item":"a","state":"lost"}' })[0].message).toMatch(/allowed values/);
        expect(contracts.checkResponse(check, { status: 422, body: '{}' })[0].message).toMatch(/message/);
        expect(contracts.checkResponse(check, { status: 500, body: '{}' })[0].message).toMatch(/status 500 is not declared/);
    });

    test('OpenAPI 3.1 usa JSON Schema 2020-12, con tipos como lista', () => {
        expect(contracts.checkRequest(peticion('POST', '/v31/things', { body: { name: null } })).violations).toEqual([]);
        expect(contracts.checkRequest(peticion('POST', '/v31/things', { body: {} })).violations).toHaveLength(1);
    });

    test('Swagger 2 valida el parámetro body y en enforce bloquea lo que no cumple', () => {
        const mal = contracts.checkRequest(peticion('POST', '/legacy/users', { body: { email: 'no-es-un-correo' } }));
        expect(mal.blocked).toBe(true);
        expect(mal.violations[0].message).toMatch(/format "email"/);
        expect(contracts.checkRequest(peticion('POST', '/legacy/users', { body: { email: 'a@b.es' } })).blocked).toBe(false);
    });

    test('se puede saltar por ruta o por petición, para probar lo que el contrato no permite', () => {
        const mal = { body: { email: 'x' } };
        expect(contracts.checkRequest(peticion('POST', '/legacy/users', mal), { route: { contract_validation: 'off' } })).toBeNull();
        expect(contracts.checkRequest(peticion('POST', '/legacy/users', { ...mal, headers: { 'x-mock-contract': 'off' } }))).toBeNull();
    });

    test('en modo off el contrato existe pero no comprueba nada', async () => {
        await contracts.update(pedidos.id, { mode: 'off' });
        expect(contracts.checkRequest(peticion('POST', '/v2/orders', { body: {} }))).toBeNull();
        await contracts.update(pedidos.id, { mode: 'report' });
    });

    test('rechaza lo que no es un OpenAPI con un error legible', async () => {
        await expect(contracts.create({ content: 'hola: mundo' })).rejects.toThrow(/not an OpenAPI or Swagger document/);
        await expect(contracts.create({ content: '{ no json' })).rejects.toThrow(/neither valid JSON nor valid YAML/);
    });

    test('la prueba en seco dice qué operación casa, sus violaciones y si se bloquearía', () => {
        const r = contracts.dryRun({ method: 'POST', path: '/v2/orders', body: { item: 'a' }, status: 201, response: { id: 'x' } });
        expect(r).toMatchObject({ matched: true, operation: 'POST /orders', would_block: false });
        expect(r.request.valid).toBe(false);
        expect(r.response.valid).toBe(false);
    });
});
