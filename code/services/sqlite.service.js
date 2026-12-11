var sqlite3 = require('sqlite3');
var path = require('path');
var fs = require('fs');
const config = require('./paths');

function sessionIsActive(fila, overrides) {
    return require('./session.service').isActive(fila, overrides);
}

// Ruta de la base de datos
const DB_DIR = config.DATA_DIR;
const DB_PATH = path.join(DB_DIR, 'database.db');

// Conexión persistente (singleton)
let _db = null;

async function initSql(){
    console.log('[DB] Inicializando base de datos SQLite...');
    console.log(`[DB] Ruta: ${DB_PATH}`);

    // Asegurar que existe el directorio data
    if (!fs.existsSync(DB_DIR)) {
        console.log('[DB] Creando directorio data...');
        fs.mkdirSync(DB_DIR, { recursive: true });
    }

    // Crear conexión persistente
    _db = await new Promise((resolve, reject) => {
        const db = new sqlite3.Database(DB_PATH, sqlite3.OPEN_READWRITE | sqlite3.OPEN_CREATE, (err) => {
            if (err) {
                console.error("[DB] Error abriendo base de datos: " + err);
                reject(err);
                return;
            }
            resolve(db);
        });
    });

    // Habilitar WAL mode para mejor concurrencia
    await new Promise((resolve) => {
        _db.run('PRAGMA journal_mode=WAL', () => resolve());
    });

    console.log('[DB] Conexión persistente establecida');
    await createTables(_db);
    console.log('[DB] Esquema verificado correctamente');
}

function getDatabase() {
    return _db;
}

async function getRuta(ruta, tipo, overrides = null) {
    console.log(`[DB] Buscando ruta: ${ruta} (método: ${tipo})`);
    const db = _db;
    const rutaSinQuery = ruta.split("?")[0];
    console.log(`[DB] Ruta sin query params: ${rutaSinQuery}`);

    // Primero buscar rutas exactas (no regex) con tipo específico o 'any' y que estén activas
    // Ordenar por: 1) tipo específico primero, 2) orden de prioridad (menor = mayor prioridad)
    const soloActivas = overrides ? '' : 'AND (activo IS NULL OR activo = 1)';
    const activaEnSesion = (fila) => !overrides || sessionIsActive(fila, overrides);
    let sql = `SELECT * FROM rutas WHERE ruta = ? AND (tipo = ? OR tipo = 'any') AND (isRegex IS NULL OR isRegex = 0) ${soloActivas} ORDER BY CASE WHEN tipo = ? THEN 0 ELSE 1 END, COALESCE(orden, 999999) ASC`;
    console.log(`[DB] Buscando coincidencia exacta...`);
    let result = await new Promise((resolve, reject) => {
        db.all(sql, [rutaSinQuery, tipo, tipo], (err, filas) => {
            if (err) {
                console.error(`[DB] Error en consulta: ${err.message}`);
                reject(err);
            }
            resolve((filas || []).find(activaEnSesion));
        });
    });

    if (result) {
        console.log(`[DB] Coincidencia exacta encontrada: ID=${result.id}, ruta=${result.ruta}`);
    }

    // Si no hay resultado, buscar con regex
    if (!result) {
        console.log(`[DB] Sin coincidencia exacta, buscando rutas regex...`);
        // Ordenar rutas regex por prioridad (menor orden = mayor prioridad)
        const regexSql = `SELECT * FROM rutas WHERE isRegex = 1 AND (tipo = ? OR tipo = 'any') ${soloActivas} ORDER BY COALESCE(orden, 999999) ASC`;
        const regexRoutes = await new Promise((resolve, reject) => {
            db.all(regexSql, [tipo], (err, rows) => {
                if (err) {
                    console.error(`[DB] Error buscando rutas regex: ${err.message}`);
                    reject(err);
                }
                resolve((rows || []).filter(activaEnSesion));
            });
        });

        console.log(`[DB] Rutas regex encontradas: ${regexRoutes.length}`);

        for (const route of regexRoutes) {
            try {
                const regex = new RegExp(route.ruta);
                console.log(`[DB] Probando regex: ${route.ruta}`);
                // Para rutas regex, usar la URL completa (con query params) para el match
                if (regex.test(ruta)) {
                    console.log(`[DB] Match con regex: ${route.ruta} (URL completa: ${ruta})`);
                    result = route;
                    break;
                }
            } catch (e) {
                console.error(`[DB] Regex inválido: ${route.ruta} - ${e.message}`);
            }
        }
    }

    if (result) {
        console.log(`[DB] Resultado final: ID=${result.id}, tiporespuesta=${result.tiporespuesta}, codigo=${result.codigo}`);
    } else {
        console.log(`[DB] No se encontró ninguna ruta configurada`);
    }

    return result;
}

async function getProxys() {
    console.log(`[DB] Obteniendo configuraciones de proxy...`);
    let sql = `SELECT * FROM rutas WHERE tiporespuesta = 'proxy' ORDER BY COALESCE(orden, 999999) ASC, LENGTH(ruta) DESC`;
    const proxies = await new Promise((resolve, reject) => {
        _db.all(sql, [], (err, result) => {
            if (err) {
                console.error(`[DB] Error obteniendo proxys: ${err.message}`);
                reject(err);
            }
            resolve(result || []);
        });
    });

    // Load fallbacks for each proxy
    for (const proxy of proxies) {
        proxy.fallbacks = await getProxyFallbacks(proxy.id);
    }

    console.log(`[DB] Proxys encontrados: ${proxies.length}`);
    return proxies;
}

async function createTables(newdb) {
    console.log('[DB] Creando/verificando tablas...');

    // Crear tabla con promesa para asegurar que termine antes de continuar
    await new Promise((resolve, reject) => {
        newdb.exec(`
        CREATE TABLE IF NOT EXISTS rutas (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            tipo TEXT NOT NULL,
            ruta TEXT NOT NULL,
            codigo TEXT NOT NULL,
            tiporespuesta TEXT NOT NULL,
            respuesta TEXT,
            data TEXT,
            esperaActiva INTEGER,
            isRegex INTEGER DEFAULT 0,
            customHeaders TEXT,
            activo INTEGER DEFAULT 1
        );`, (err) => {
            if (err) {
                console.error('[DB] Error creando tabla:', err.message);
                reject(err);
            } else {
                console.log('[DB] Tabla rutas verificada');
                resolve();
            }
        });
    });

    // Añadir columnas si no existen (para BD existentes)
    const addColumn = (db, column, definition) => {
        return new Promise((resolve) => {
            db.run(`ALTER TABLE rutas ADD COLUMN ${column} ${definition}`, (err) => {
                if (err && err.message.includes('duplicate column')) {
                    console.log(`[DB] Columna ${column}: ya existe`);
                } else if (!err) {
                    console.log(`[DB] Columna ${column}: añadida`);
                }
                resolve();
            });
        });
    };

    await addColumn(newdb, 'isRegex', 'INTEGER DEFAULT 0');
    await addColumn(newdb, 'customHeaders', 'TEXT');
    await addColumn(newdb, 'activo', 'INTEGER DEFAULT 1');
    await addColumn(newdb, 'orden', 'INTEGER DEFAULT 0');
    await addColumn(newdb, 'fileName', 'TEXT');
    await addColumn(newdb, 'filePath', 'TEXT');
    await addColumn(newdb, 'fileMimeType', 'TEXT');
    await addColumn(newdb, 'tags', 'TEXT');
    await addColumn(newdb, 'operationId', 'TEXT');
    await addColumn(newdb, 'summary', 'TEXT');
    await addColumn(newdb, 'description', 'TEXT');
    await addColumn(newdb, 'requestBodyExample', 'TEXT');
    await addColumn(newdb, 'proxy_timeout', 'INTEGER DEFAULT 30000');
    await addColumn(newdb, 'graphql_schema', 'TEXT');
    await addColumn(newdb, 'graphql_proxy_url', 'TEXT');
    // Transformaciones de rutas proxy: reglas declarativas sobre la petición
    // y scripts de transformación (ver script-runner.service.js)
    await addColumn(newdb, 'proxy_request_headers', 'TEXT');
    await addColumn(newdb, 'proxy_request_params', 'TEXT');
    await addColumn(newdb, 'proxy_pre_script', 'TEXT');
    await addColumn(newdb, 'proxy_post_script', 'TEXT');
    // Modo grabación: convierte en mocks lo que va respondiendo el backend
    await addColumn(newdb, 'recording', 'INTEGER DEFAULT 0');
    await addColumn(newdb, 'recording_mode', "TEXT DEFAULT 'update'");
    // Latencia y fallos provocados (ver fault.service.js)
    await addColumn(newdb, 'latency_mode', "TEXT DEFAULT 'none'");
    await addColumn(newdb, 'latency_ms', 'INTEGER DEFAULT 0');
    await addColumn(newdb, 'latency_max_ms', 'INTEGER DEFAULT 0');
    await addColumn(newdb, 'fault_rate', 'INTEGER DEFAULT 0');
    await addColumn(newdb, 'fault_type', "TEXT DEFAULT 'error'");
    await addColumn(newdb, 'fault_status', "TEXT DEFAULT '500'");
    // Plantillas en la respuesta. Desactivado por defecto: una respuesta puede
    // llevar {{...}} de forma legítima y sustituirlo por sorpresa rompería
    // rutas que ya funcionan
    await addColumn(newdb, 'templating', 'INTEGER DEFAULT 0');
    // Qué hacer cuando se agota la secuencia: repetir el último paso o volver a empezar
    await addColumn(newdb, 'sequence_mode', "TEXT DEFAULT 'stick'");
    // Script ms.* en rutas mock: el mismo motor que el post-script del proxy
    await addColumn(newdb, 'mock_script', 'TEXT');
    // SSE: si al acabar los eventos se vuelve a empezar en vez de cerrar
    await addColumn(newdb, 'sse_loop', 'INTEGER DEFAULT 0');
    await addColumn(newdb, 'wait_timeout_ms', 'INTEGER DEFAULT 0');
    await addColumn(newdb, 'contract_validation', "TEXT DEFAULT 'inherit'");
    await addColumn(newdb, 'source_file', 'TEXT');
    await addColumn(newdb, 'source_hash', 'TEXT');

    // Crear índices para optimizar búsquedas de rutas
    await new Promise((resolve) => {
        newdb.exec(`
            CREATE INDEX IF NOT EXISTS idx_rutas_ruta_tipo ON rutas(ruta, tipo);
            CREATE INDEX IF NOT EXISTS idx_rutas_tiporespuesta_activo ON rutas(tiporespuesta, activo);
            CREATE INDEX IF NOT EXISTS idx_rutas_orden ON rutas(orden);
        `, (err) => {
            if (!err) console.log('[DB] Indices verificados');
            resolve();
        });
    });

    // Normalización de customHeaders con doble codificación JSON.
    // El panel manda el array ya serializado y el servidor volvía a
    // serializarlo, así que quedaba '"[{\"action\":...}]"': ni el formulario
    // los releía ni el servidor los aplicaba. Se desenvuelve una sola vez y es
    // idempotente, porque solo actúa cuando el valor parsea a texto.
    await new Promise((resolve) => {
        newdb.all(`SELECT id, customHeaders FROM rutas WHERE customHeaders IS NOT NULL AND customHeaders != ''`, [], (err, rows) => {
            if (err || !rows || rows.length === 0) return resolve();

            const updates = [];
            for (const row of rows) {
                let value = row.customHeaders;
                let unwrapped = false;
                // Cada guardado añadía una capa, así que puede haber varias
                for (let i = 0; i < 5; i++) {
                    try {
                        const parsed = JSON.parse(value);
                        if (typeof parsed !== 'string') break;
                        value = parsed;
                        unwrapped = true;
                    } catch (e) {
                        break;
                    }
                }
                if (unwrapped) {
                    updates.push(new Promise((done) => {
                        newdb.run('UPDATE rutas SET customHeaders = ? WHERE id = ?', [value, row.id], () => done());
                    }));
                }
            }

            Promise.all(updates).then(() => {
                if (updates.length > 0) {
                    console.log(`[DB] customHeaders normalizados en ${updates.length} ruta(s)`);
                }
                resolve();
            });
        });
    });

    // Entornos y sus variables.
    //
    // Solo uno está activo a la vez: las variables se resuelven contra él, así
    // que "cuál está activo" es estado global y no una preferencia por pestaña.
    await new Promise((resolve) => {
        newdb.exec(`
            CREATE TABLE IF NOT EXISTS environments (
                id TEXT PRIMARY KEY,
                name TEXT NOT NULL UNIQUE COLLATE NOCASE,
                activo INTEGER DEFAULT 0
            );
            CREATE TABLE IF NOT EXISTS environment_vars (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                environment_id TEXT NOT NULL,
                clave TEXT NOT NULL,
                valor TEXT,
                FOREIGN KEY (environment_id) REFERENCES environments(id) ON DELETE CASCADE,
                UNIQUE(environment_id, clave)
            );
            CREATE INDEX IF NOT EXISTS idx_env_vars_env ON environment_vars(environment_id);
        `, (err) => {
            if (!err) console.log('[DB] Tablas de entornos verificadas');
            resolve();
        });
    });

    // Un entorno de partida, para que el selector nunca esté vacío y la
    // funcionalidad se vea sin tener que crear nada primero
    await new Promise((resolve) => {
        newdb.get('SELECT COUNT(*) as total FROM environments', [], (err, row) => {
            if (err || (row && row.total > 0)) return resolve();
            const crypto = require('crypto');
            newdb.run('INSERT INTO environments (id, name, activo) VALUES (?, ?, 1)',
                [crypto.randomUUID(), 'default'], () => {
                    console.log('[DB] Entorno "default" creado');
                    resolve();
                });
        });
    });

    // Crear tabla de tags registry
    await new Promise((resolve) => {
        newdb.exec(`
            CREATE TABLE IF NOT EXISTS tags (
                id TEXT PRIMARY KEY,
                name TEXT NOT NULL UNIQUE COLLATE NOCASE,
                color TEXT NOT NULL DEFAULT '#6366f1'
            );
            CREATE INDEX IF NOT EXISTS idx_tags_name ON tags(name);
        `, (err) => {
            if (!err) console.log('[DB] Tabla tags verificada');
            resolve();
        });
    });

    // Reconciliación de los tags que llevan las rutas contra el registro.
    //
    // Una ruta creada por MCP podía traer tags que el registro no conocía, con
    // un id inventado por quien llamó. Eso dejaba el desplegable de filtros
    // vacío (se llena del registro) y, peor, el filtro casa por id, así que ni
    // creando el tag después a mano se encontraba la ruta.
    //
    // Aquí se registran los que falten y se corrige el id al del registro. Es
    // idempotente: en cuanto están alineados no vuelve a tocar nada.
    await new Promise((resolve) => {
        newdb.all(`SELECT id, tags FROM rutas WHERE tags IS NOT NULL AND tags != '' AND tags != '[]'`, [], async (err, rows) => {
            if (err || !rows || rows.length === 0) return resolve();

            let corregidas = 0;
            for (const row of rows) {
                let lista;
                try {
                    lista = JSON.parse(row.tags);
                } catch (e) {
                    continue;
                }
                if (!Array.isArray(lista) || lista.length === 0) continue;

                const canonicos = [];
                for (const tag of lista) {
                    const nombre = typeof tag === 'string' ? tag : (tag && tag.name);
                    if (!nombre || !String(nombre).trim()) continue;
                    try {
                        const fila = await getOrCreateTag(String(nombre), (tag && tag.color) || undefined);
                        canonicos.push({ id: fila.id, name: fila.name, color: fila.color });
                    } catch (e) {
                        if (tag && tag.id) canonicos.push(tag);
                    }
                }

                const nuevo = JSON.stringify(canonicos);
                if (nuevo !== row.tags) {
                    await new Promise((done) => {
                        newdb.run('UPDATE rutas SET tags = ? WHERE id = ?', [nuevo, row.id], () => done());
                    });
                    corregidas += 1;
                }
            }

            if (corregidas > 0) {
                console.log(`[DB] Tags reconciliados con el registro en ${corregidas} ruta(s)`);
            }
            resolve();
        });
    });

    // Crear tabla de respuestas condicionales
    await new Promise((resolve) => {
        newdb.exec(`
            CREATE TABLE IF NOT EXISTS conditional_responses (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                route_id INTEGER NOT NULL,
                orden INTEGER DEFAULT 0,
                nombre TEXT,
                criteria TEXT NOT NULL,
                codigo TEXT,
                tiporespuesta TEXT,
                respuesta TEXT,
                customHeaders TEXT,
                activo INTEGER DEFAULT 1,
                FOREIGN KEY (route_id) REFERENCES rutas(id) ON DELETE CASCADE
            );
            CREATE INDEX IF NOT EXISTS idx_conditions_route_orden ON conditional_responses(route_id, orden);
        `, (err) => {
            if (!err) console.log('[DB] Tabla conditional_responses verificada');
            resolve();
        });
    });

    // Escenarios con estado: respuestas en secuencia según la vez que se llama
    await new Promise((resolve) => {
        newdb.exec(`
            CREATE TABLE IF NOT EXISTS route_sequences (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                route_id INTEGER NOT NULL,
                orden INTEGER DEFAULT 0,
                nombre TEXT,
                codigo TEXT,
                tiporespuesta TEXT,
                respuesta TEXT,
                customHeaders TEXT,
                repeticiones INTEGER DEFAULT 1,
                activo INTEGER DEFAULT 1,
                FOREIGN KEY (route_id) REFERENCES rutas(id) ON DELETE CASCADE
            );
            CREATE INDEX IF NOT EXISTS idx_sequences_route_orden ON route_sequences(route_id, orden);
        `, (err) => {
            if (!err) console.log('[DB] Tabla route_sequences verificada');
            resolve();
        });
    });

    // Crear tabla de proxy fallbacks
    await new Promise((resolve) => {
        newdb.exec(`
            CREATE TABLE IF NOT EXISTS proxy_fallbacks (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                route_id INTEGER NOT NULL,
                orden INTEGER DEFAULT 0,
                nombre TEXT,
                path_pattern TEXT NOT NULL,
                error_types TEXT NOT NULL,
                codigo TEXT DEFAULT '200',
                tiporespuesta TEXT DEFAULT 'json',
                respuesta TEXT,
                customHeaders TEXT,
                activo INTEGER DEFAULT 1,
                FOREIGN KEY (route_id) REFERENCES rutas(id) ON DELETE CASCADE
            );
            CREATE INDEX IF NOT EXISTS idx_fallbacks_route_orden ON proxy_fallbacks(route_id, orden);
        `, (err) => {
            if (!err) console.log('[DB] Tabla proxy_fallbacks verificada');
            resolve();
        });
    });

    // Crear tabla de condiciones para fallbacks
    await new Promise((resolve) => {
        newdb.exec(`
            CREATE TABLE IF NOT EXISTS proxy_fallback_conditions (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                fallback_id INTEGER NOT NULL,
                orden INTEGER DEFAULT 0,
                nombre TEXT,
                criteria TEXT NOT NULL,
                codigo TEXT,
                tiporespuesta TEXT,
                respuesta TEXT,
                customHeaders TEXT,
                activo INTEGER DEFAULT 1,
                FOREIGN KEY (fallback_id) REFERENCES proxy_fallbacks(id) ON DELETE CASCADE
            );
            CREATE INDEX IF NOT EXISTS idx_fallback_conditions_orden ON proxy_fallback_conditions(fallback_id, orden);
        `, (err) => {
            if (!err) console.log('[DB] Tabla proxy_fallback_conditions verificada');
            resolve();
        });
    });

    // Inicializar orden para rutas existentes que no lo tengan
    // Proxies empiezan en 99999999 y decrementan
    // Rutas normales empiezan en 1 y incrementan
    await new Promise((resolve) => {
        // Primero las rutas normales (no proxy)
        newdb.all(`SELECT id FROM rutas WHERE (tiporespuesta != 'proxy' OR tiporespuesta IS NULL) AND (orden IS NULL OR orden = 0) ORDER BY id`, [], (err, rows) => {
            if (!err && rows && rows.length > 0) {
                let order = 1;
                rows.forEach((row) => {
                    newdb.run(`UPDATE rutas SET orden = ? WHERE id = ?`, [order, row.id]);
                    order++;
                });
                console.log(`[DB] Orden inicializado para ${rows.length} rutas normales`);
            }
            resolve();
        });
    });

    await new Promise((resolve) => {
        // Luego los proxies
        newdb.all(`SELECT id FROM rutas WHERE tiporespuesta = 'proxy' AND (orden IS NULL OR orden = 0 OR orden < 99000000) ORDER BY id DESC`, [], (err, rows) => {
            if (!err && rows && rows.length > 0) {
                let order = 99999999;
                rows.forEach((row) => {
                    newdb.run(`UPDATE rutas SET orden = ? WHERE id = ?`, [order, row.id]);
                    order--;
                });
                console.log(`[DB] Orden inicializado para ${rows.length} proxies`);
            }
            resolve();
        });
    });

    // Crear tabla de operaciones GraphQL
    await new Promise((resolve) => {
        newdb.exec(`
            CREATE TABLE IF NOT EXISTS graphql_operations (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                route_id INTEGER NOT NULL,
                orden INTEGER DEFAULT 0,
                operationType TEXT NOT NULL DEFAULT 'query',
                operationName TEXT NOT NULL,
                respuesta TEXT,
                activo INTEGER DEFAULT 1,
                FOREIGN KEY (route_id) REFERENCES rutas(id) ON DELETE CASCADE
            );
            CREATE INDEX IF NOT EXISTS idx_graphql_ops_route_orden ON graphql_operations(route_id, orden);
        `, (err) => {
            if (!err) console.log('[DB] Tabla graphql_operations verificada');
            resolve();
        });
    });

    // Añadir columna useProxy a graphql_operations (para BD existentes)
    const addGqlColumn = (db, column, definition) => {
        return new Promise((resolve) => {
            db.run(`ALTER TABLE graphql_operations ADD COLUMN ${column} ${definition}`, (err) => {
                if (err && err.message.includes('duplicate column')) {
                    console.log(`[DB] Columna graphql_operations.${column}: ya existe`);
                } else if (!err) {
                    console.log(`[DB] Columna graphql_operations.${column}: añadida`);
                }
                resolve();
            });
        });
    };
    await addGqlColumn(newdb, 'useProxy', 'INTEGER DEFAULT 0');

    // Log persistente. Los índices están pensados para las consultas de la
    // pantalla: rango temporal siempre, y filtros por tipo, nivel y código.
    await new Promise((resolve) => {
        newdb.exec(`
            CREATE TABLE IF NOT EXISTS logs (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                ts TEXT NOT NULL,
                ts_ms INTEGER NOT NULL,
                type TEXT NOT NULL,
                level TEXT NOT NULL,
                method TEXT,
                url TEXT,
                status INTEGER,
                duration INTEGER,
                route_id INTEGER,
                target TEXT,
                message TEXT,
                details TEXT,
                trace_id TEXT,
                step TEXT,
                seq INTEGER
            );
            CREATE INDEX IF NOT EXISTS idx_logs_ts ON logs(ts_ms DESC);
            CREATE INDEX IF NOT EXISTS idx_logs_trace ON logs(trace_id, seq);
            CREATE INDEX IF NOT EXISTS idx_logs_type ON logs(type);
            CREATE INDEX IF NOT EXISTS idx_logs_level ON logs(level);
            CREATE INDEX IF NOT EXISTS idx_logs_status ON logs(status);
        `, (err) => {
            if (!err) console.log('[DB] Tabla logs verificada');
            resolve();
        });
    });

    // Columnas de traza para bases que ya existían
    for (const columna of [['trace_id', 'TEXT'], ['step', 'TEXT'], ['seq', 'INTEGER'], ['session', 'TEXT']]) {
        await new Promise((resolve) => {
            newdb.run(`ALTER TABLE logs ADD COLUMN ${columna[0]} ${columna[1]}`, (err) => {
                if (err && !err.message.includes('duplicate column')) {
                    console.error(`[DB] Error añadiendo logs.${columna[0]}: ${err.message}`);
                }
                resolve();
            });
        });
    }
    await new Promise((resolve) => {
        newdb.run('CREATE INDEX IF NOT EXISTS idx_logs_trace ON logs(trace_id, seq)', () => resolve());
    });
    await new Promise((resolve) => {
        newdb.run('CREATE INDEX IF NOT EXISTS idx_logs_session ON logs(session, ts_ms DESC)', () => resolve());
    });

    await new Promise((resolve) => {
        newdb.exec(`
            CREATE TABLE IF NOT EXISTS route_callbacks (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                route_id INTEGER NOT NULL,
                orden INTEGER DEFAULT 0,
                nombre TEXT,
                activo INTEGER DEFAULT 1,
                method TEXT NOT NULL DEFAULT 'POST',
                url TEXT NOT NULL,
                headers TEXT,
                body TEXT,
                delay_ms INTEGER DEFAULT 0,
                timeout_ms INTEGER DEFAULT 10000,
                retries INTEGER DEFAULT 0,
                retry_delay_ms INTEGER DEFAULT 1000,
                criteria TEXT,
                FOREIGN KEY (route_id) REFERENCES rutas(id) ON DELETE CASCADE
            );
            CREATE INDEX IF NOT EXISTS idx_route_callbacks_route ON route_callbacks(route_id, orden);
        `, () => resolve());
    });

    await new Promise((resolve) => {
        newdb.exec(`
            CREATE TABLE IF NOT EXISTS contracts (
                id TEXT PRIMARY KEY,
                name TEXT NOT NULL,
                source TEXT NOT NULL,
                mode TEXT NOT NULL DEFAULT 'report',
                base_path TEXT,
                validate_responses INTEGER NOT NULL DEFAULT 1,
                created_at TEXT NOT NULL,
                updated_at TEXT NOT NULL
            );
        `, () => resolve());
    });

    // Tokens de conexión MCP.
    // El token se guarda en claro a propósito: el panel no tiene autenticación,
    // así que quien puede leer la tabla ya puede crear tokens nuevos, y en
    // cambio poder volver a copiarlo evita tener que rehacer la conexión.
    await new Promise((resolve) => {
        newdb.exec(`
            CREATE TABLE IF NOT EXISTS mcp_tokens (
                id TEXT PRIMARY KEY,
                nombre TEXT NOT NULL,
                token TEXT NOT NULL UNIQUE,
                created_at TEXT NOT NULL,
                last_used_at TEXT,
                activo INTEGER DEFAULT 1
            );
            CREATE INDEX IF NOT EXISTS idx_mcp_tokens_token ON mcp_tokens(token);
        `, (err) => {
            if (!err) console.log('[DB] Tabla mcp_tokens verificada');
            resolve();
        });
    });

    // Crear tabla de mensajes WebSocket
    await new Promise((resolve) => {
        newdb.exec(`
            CREATE TABLE IF NOT EXISTS websocket_messages (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                route_id INTEGER NOT NULL,
                orden INTEGER DEFAULT 0,
                event_type TEXT NOT NULL DEFAULT 'onMessage',
                match_pattern TEXT,
                is_regex INTEGER DEFAULT 0,
                respuesta TEXT,
                delay INTEGER DEFAULT 0,
                send_interval INTEGER DEFAULT 0,
                activo INTEGER DEFAULT 1,
                nombre TEXT,
                FOREIGN KEY (route_id) REFERENCES rutas(id) ON DELETE CASCADE
            );
            CREATE INDEX IF NOT EXISTS idx_ws_messages_route_orden ON websocket_messages(route_id, orden);
        `, (err) => {
            if (!err) console.log('[DB] Tabla websocket_messages verificada');
            resolve();
        });
    });

    console.log('[DB] Inicialización de tablas completada');
}

// Obtener respuestas condicionales para una ruta (ordenadas)
async function getConditionalResponses(routeId) {
    const sql = `SELECT * FROM conditional_responses
                 WHERE route_id = ? AND (activo = 1 OR activo IS NULL)
                 ORDER BY orden ASC`;
    return new Promise((resolve, reject) => {
        _db.all(sql, [routeId], (err, rows) => {
            if (err) {
                console.error(`[DB] Error obteniendo condiciones: ${err.message}`);
                reject(err);
            } else {
                resolve(rows || []);
            }
        });
    });
}

// Guardar respuestas condicionales (reemplaza todas las existentes)
async function getRouteSequence(routeId) {
    return new Promise((resolve, reject) => {
        _db.all('SELECT * FROM route_sequences WHERE route_id = ? AND activo = 1 ORDER BY orden ASC',
            [routeId], (err, rows) => {
                if (err) reject(err); else resolve(rows || []);
            });
    });
}

async function getAllRouteSequence(routeId) {
    return new Promise((resolve, reject) => {
        _db.all('SELECT * FROM route_sequences WHERE route_id = ? ORDER BY orden ASC',
            [routeId], (err, rows) => {
                if (err) reject(err); else resolve(rows || []);
            });
    });
}

async function saveRouteSequence(routeId, pasos) {
    await new Promise((resolve, reject) => {
        _db.run('DELETE FROM route_sequences WHERE route_id = ?', [routeId], (err) => {
            if (err) reject(err); else resolve();
        });
    });

    for (let i = 0; i < pasos.length; i++) {
        const p = pasos[i];
        const customHeaders = p.customHeaders
            ? (typeof p.customHeaders === 'string' ? p.customHeaders : JSON.stringify(p.customHeaders))
            : null;
        await new Promise((resolve, reject) => {
            _db.run(`INSERT INTO route_sequences
                     (route_id, orden, nombre, codigo, tiporespuesta, respuesta, customHeaders, repeticiones, activo)
                     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
                [routeId, i, p.nombre || null, p.codigo || null, p.tiporespuesta || null,
                 p.respuesta || null, customHeaders,
                 // Un paso puede durar varias llamadas: "processing" tres veces
                 Math.max(1, parseInt(p.repeticiones) || 1),
                 p.activo !== false ? 1 : 0],
                (err) => { if (err) reject(err); else resolve(); });
        });
    }

    console.log(`[DB] Guardados ${pasos.length} pasos de secuencia para ruta ${routeId}`);
}

async function saveConditionalResponses(routeId, conditions) {
    // Eliminar condiciones existentes
    await new Promise((resolve, reject) => {
        _db.run('DELETE FROM conditional_responses WHERE route_id = ?', [routeId], (err) => {
            if (err) reject(err);
            else resolve();
        });
    });

    // Insertar nuevas condiciones
    for (let i = 0; i < conditions.length; i++) {
        const c = conditions[i];
        // Stringify customHeaders if it's an array
        const customHeaders = c.customHeaders ?
            (typeof c.customHeaders === 'string' ? c.customHeaders : JSON.stringify(c.customHeaders)) : null;
        await new Promise((resolve, reject) => {
            _db.run(`INSERT INTO conditional_responses
                     (route_id, orden, nombre, criteria, codigo, tiporespuesta, respuesta, customHeaders, activo)
                     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
                [routeId, i, c.nombre || null, c.criteria, c.codigo || null, c.tiporespuesta || null,
                 c.respuesta || null, customHeaders, c.activo !== false ? 1 : 0],
                (err) => {
                    if (err) reject(err);
                    else resolve();
                });
        });
    }

    console.log(`[DB] Guardadas ${conditions.length} condiciones para ruta ${routeId}`);
}

// Eliminar condiciones de una ruta (usado al eliminar la ruta)
async function deleteConditionalResponses(routeId) {
    return new Promise((resolve, reject) => {
        _db.run('DELETE FROM conditional_responses WHERE route_id = ?', [routeId], (err) => {
            if (err) reject(err);
            else resolve();
        });
    });
}

// ===== TAGS FUNCTIONS =====

// Get all tags from registry
async function getAllTags() {
    const sql = `SELECT * FROM tags ORDER BY name ASC`;
    return new Promise((resolve, reject) => {
        _db.all(sql, [], (err, rows) => {
            if (err) {
                console.error(`[DB] Error obteniendo tags: ${err.message}`);
                reject(err);
            } else {
                resolve(rows || []);
            }
        });
    });
}

// Create or get existing tag
async function getOrCreateTag(name, color) {
    const normalizedName = name.trim();
    // Try to get existing
    const existing = await new Promise((resolve, reject) => {
        _db.get('SELECT * FROM tags WHERE name = ? COLLATE NOCASE', [normalizedName], (err, row) => {
            if (err) reject(err);
            else resolve(row);
        });
    });

    if (existing) return existing;

    // Create new
    const crypto = require('crypto');
    const id = crypto.randomUUID();
    await new Promise((resolve, reject) => {
        _db.run('INSERT INTO tags (id, name, color) VALUES (?, ?, ?)', [id, normalizedName, color || '#6366f1'], (err) => {
            if (err) reject(err);
            else resolve();
        });
    });

    console.log(`[DB] Tag creado: ${normalizedName} (${color})`);
    return { id, name: normalizedName, color: color || '#6366f1' };
}

// Update tag color
async function updateTagColor(id, color) {
    return new Promise((resolve, reject) => {
        _db.run('UPDATE tags SET color = ? WHERE id = ?', [color, id], (err) => {
            if (err) reject(err);
            else {
                console.log(`[DB] Tag ${id} color actualizado a ${color}`);
                resolve();
            }
        });
    });
}

// Delete tag from registry and remove from all routes
async function deleteTag(id) {
    return new Promise((resolve, reject) => {
        // First, get all routes that have tags
        _db.all('SELECT id, tags FROM rutas WHERE tags IS NOT NULL AND tags != ""', [], (err, rows) => {
            if (err) {
                reject(err);
                return;
            }

            // Update routes that contain this tag
            const updatePromises = rows.map(row => {
                return new Promise((resolveUpdate, rejectUpdate) => {
                    try {
                        const tags = JSON.parse(row.tags || '[]');
                        const filteredTags = tags.filter(tag => tag.id !== id);

                        // Only update if the tag was actually removed
                        if (filteredTags.length !== tags.length) {
                            const newTagsJson = JSON.stringify(filteredTags);
                            _db.run('UPDATE rutas SET tags = ? WHERE id = ?', [newTagsJson, row.id], (updateErr) => {
                                if (updateErr) rejectUpdate(updateErr);
                                else {
                                    console.log(`[DB] Tag ${id} eliminado de ruta ${row.id}`);
                                    resolveUpdate();
                                }
                            });
                        } else {
                            resolveUpdate();
                        }
                    } catch (parseErr) {
                        // Skip rows with invalid JSON
                        resolveUpdate();
                    }
                });
            });

            // After updating all routes, delete the tag from the registry
            Promise.all(updatePromises)
                .then(() => {
                    _db.run('DELETE FROM tags WHERE id = ?', [id], (deleteErr) => {
                        if (deleteErr) reject(deleteErr);
                        else {
                            console.log(`[DB] Tag ${id} eliminado del registro`);
                            resolve();
                        }
                    });
                })
                .catch(reject);
        });
    });
}

class TagError extends Error {
    constructor(message, status) {
        super(message);
        this.name = 'TagError';
        this.status = status;
    }
}

function consultar(metodo, sql, params = []) {
    return new Promise((resolve, reject) => {
        _db[metodo](sql, params, function (err, resultado) {
            if (err) reject(err);
            else resolve(metodo === 'run' ? this : resultado);
        });
    });
}

async function reescribirTagsDeRutas(transformar) {
    const filas = await consultar('all', `SELECT id, tags FROM rutas WHERE tags IS NOT NULL AND tags != '' AND tags != '[]'`);
    let cambiadas = 0;
    for (const fila of filas) {
        let tags;
        try { tags = JSON.parse(fila.tags); } catch (e) { continue; }
        if (!Array.isArray(tags)) continue;
        const nuevos = transformar(tags);
        if (!nuevos) continue;
        await consultar('run', 'UPDATE rutas SET tags = ? WHERE id = ?', [JSON.stringify(nuevos), fila.id]);
        cambiadas += 1;
    }
    return cambiadas;
}

async function getTagUsage() {
    const filas = await consultar('all', `SELECT tags FROM rutas WHERE tags IS NOT NULL AND tags != '' AND tags != '[]'`);
    const usos = {};
    for (const fila of filas) {
        let tags;
        try { tags = JSON.parse(fila.tags); } catch (e) { continue; }
        if (!Array.isArray(tags)) continue;
        for (const id of new Set(tags.map(tag => tag && tag.id).filter(Boolean))) {
            usos[id] = (usos[id] || 0) + 1;
        }
    }
    return usos;
}

async function updateTag(id, { name, color } = {}) {
    const actual = await consultar('get', 'SELECT * FROM tags WHERE id = ?', [id]);
    if (!actual) throw new TagError('Tag not found', 404);

    const nombre = name === undefined ? actual.name : String(name).trim();
    if (!nombre) throw new TagError('Tag name is required', 400);
    const nuevoColor = color || actual.color;

    if (nombre.toLowerCase() !== actual.name.toLowerCase()) {
        const otro = await consultar('get', 'SELECT id FROM tags WHERE name = ? COLLATE NOCASE AND id != ?', [nombre, id]);
        if (otro) throw new TagError(`A tag named "${nombre}" already exists`, 409);
    }

    await consultar('run', 'UPDATE tags SET name = ?, color = ? WHERE id = ?', [nombre, nuevoColor, id]);
    const rutas = await reescribirTagsDeRutas(tags => {
        if (!tags.some(tag => tag && tag.id === id)) return null;
        return tags.map(tag => (tag && tag.id === id ? { ...tag, name: nombre, color: nuevoColor } : tag));
    });

    console.log(`[DB] Tag ${id} actualizado: ${nombre} (${nuevoColor}) en ${rutas} ruta(s)`);
    return { tag: { ...actual, name: nombre, color: nuevoColor }, routes: rutas };
}

async function mergeTags(sourceIds, targetId) {
    const origenes = [...new Set((sourceIds || []).filter(id => id && id !== targetId))];
    if (!origenes.length) throw new TagError('No source tags provided', 400);

    const destino = await consultar('get', 'SELECT * FROM tags WHERE id = ?', [targetId]);
    if (!destino) throw new TagError('Target tag not found', 404);

    const marcaDestino = { id: destino.id, name: destino.name, color: destino.color };
    const rutas = await reescribirTagsDeRutas(tags => {
        if (!tags.some(tag => tag && origenes.includes(tag.id))) return null;
        const resultado = [];
        for (const tag of tags) {
            const esDestino = tag && (tag.id === targetId || origenes.includes(tag.id));
            if (!esDestino) resultado.push(tag);
            else if (!resultado.some(t => t && t.id === targetId)) resultado.push(marcaDestino);
        }
        return resultado;
    });

    const huecos = origenes.map(() => '?').join(', ');
    await consultar('run', `DELETE FROM tags WHERE id IN (${huecos})`, origenes);

    console.log(`[DB] ${origenes.length} tag(s) fusionados en ${destino.name} (${rutas} ruta(s))`);
    return { tag: destino, merged: origenes.length, routes: rutas };
}

// ===== PROXY FALLBACKS FUNCTIONS =====

// Get active proxy fallbacks for a route (ordered)
async function getProxyFallbacks(routeId) {
    const sql = `SELECT * FROM proxy_fallbacks
                 WHERE route_id = ? AND (activo = 1 OR activo IS NULL)
                 ORDER BY orden ASC`;
    return new Promise((resolve, reject) => {
        _db.all(sql, [routeId], (err, rows) => {
            if (err) {
                console.error(`[DB] Error obteniendo fallbacks: ${err.message}`);
                reject(err);
            } else {
                resolve(rows || []);
            }
        });
    });
}

// Get all proxy fallbacks for a route (including inactive, for edit form)
async function getAllProxyFallbacks(routeId) {
    const sql = `SELECT * FROM proxy_fallbacks WHERE route_id = ? ORDER BY orden ASC`;
    return new Promise((resolve, reject) => {
        _db.all(sql, [routeId], (err, rows) => {
            if (err) {
                console.error(`[DB] Error obteniendo fallbacks: ${err.message}`);
                reject(err);
            } else {
                resolve(rows || []);
            }
        });
    });
}

// Save proxy fallbacks (replaces all existing)
async function saveProxyFallbacks(routeId, fallbacks) {
    // Delete existing fallbacks
    await new Promise((resolve, reject) => {
        _db.run('DELETE FROM proxy_fallbacks WHERE route_id = ?', [routeId], (err) => {
            if (err) reject(err);
            else resolve();
        });
    });

    // Insert new fallbacks
    for (let i = 0; i < fallbacks.length; i++) {
        const f = fallbacks[i];
        // Stringify customHeaders if it's an array
        const customHeaders = f.customHeaders ?
            (typeof f.customHeaders === 'string' ? f.customHeaders : JSON.stringify(f.customHeaders)) : null;
        await new Promise((resolve, reject) => {
            _db.run(`INSERT INTO proxy_fallbacks
                     (route_id, orden, nombre, path_pattern, error_types, codigo, tiporespuesta, respuesta, customHeaders, activo)
                     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
                [routeId, i, f.nombre || null, f.path_pattern,
                 typeof f.error_types === 'string' ? f.error_types : JSON.stringify(f.error_types),
                 f.codigo || '200', f.tiporespuesta || 'json',
                 f.respuesta || null, customHeaders, f.activo !== false ? 1 : 0],
                (err) => {
                    if (err) reject(err);
                    else resolve();
                });
        });
    }

    console.log(`[DB] Guardados ${fallbacks.length} fallbacks para ruta ${routeId}`);
}

// Delete fallbacks for a route
async function deleteProxyFallbacks(routeId) {
    return new Promise((resolve, reject) => {
        _db.run('DELETE FROM proxy_fallbacks WHERE route_id = ?', [routeId], (err) => {
            if (err) reject(err);
            else resolve();
        });
    });
}

// ===== PROXY FALLBACK CONDITIONS =====

// Get active conditions for a fallback
async function getFallbackConditions(fallbackId) {
    const sql = `SELECT * FROM proxy_fallback_conditions
                 WHERE fallback_id = ? AND (activo = 1 OR activo IS NULL)
                 ORDER BY orden ASC`;
    return new Promise((resolve, reject) => {
        _db.all(sql, [fallbackId], (err, rows) => {
            if (err) {
                console.error(`[DB] Error obteniendo condiciones de fallback: ${err.message}`);
                reject(err);
            } else {
                resolve(rows || []);
            }
        });
    });
}

// Get all conditions for a fallback (including inactive, for edit form)
async function getAllFallbackConditions(fallbackId) {
    const sql = `SELECT * FROM proxy_fallback_conditions WHERE fallback_id = ? ORDER BY orden ASC`;
    return new Promise((resolve, reject) => {
        _db.all(sql, [fallbackId], (err, rows) => {
            if (err) {
                console.error(`[DB] Error obteniendo condiciones de fallback: ${err.message}`);
                reject(err);
            } else {
                resolve(rows || []);
            }
        });
    });
}

// Save fallback conditions (replaces all existing)
async function saveFallbackConditions(fallbackId, conditions) {
    // Delete existing conditions
    await new Promise((resolve, reject) => {
        _db.run('DELETE FROM proxy_fallback_conditions WHERE fallback_id = ?', [fallbackId], (err) => {
            if (err) reject(err);
            else resolve();
        });
    });

    // Insert new conditions
    for (let i = 0; i < conditions.length; i++) {
        const c = conditions[i];
        // Stringify customHeaders if it's an array
        const customHeaders = c.customHeaders ?
            (typeof c.customHeaders === 'string' ? c.customHeaders : JSON.stringify(c.customHeaders)) : null;
        await new Promise((resolve, reject) => {
            _db.run(`INSERT INTO proxy_fallback_conditions
                     (fallback_id, orden, nombre, criteria, codigo, tiporespuesta, respuesta, customHeaders, activo)
                     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
                [fallbackId, i, c.nombre || null, c.criteria,
                 c.codigo || null, c.tiporespuesta || null,
                 c.respuesta || null, customHeaders, c.activo !== false ? 1 : 0],
                (err) => {
                    if (err) reject(err);
                    else resolve();
                });
        });
    }

    console.log(`[DB] Guardadas ${conditions.length} condiciones para fallback ${fallbackId}`);
}

// Delete conditions for a fallback
async function deleteFallbackConditions(fallbackId) {
    return new Promise((resolve, reject) => {
        _db.run('DELETE FROM proxy_fallback_conditions WHERE fallback_id = ?', [fallbackId], (err) => {
            if (err) reject(err);
            else resolve();
        });
    });
}

// ===== GRAPHQL OPERATIONS FUNCTIONS =====

// Obtener operaciones GraphQL activas para una ruta (ordenadas)
async function getGraphQLOperations(routeId) {
    const sql = `SELECT * FROM graphql_operations
                 WHERE route_id = ? AND (activo = 1 OR activo IS NULL)
                 ORDER BY orden ASC`;
    return new Promise((resolve, reject) => {
        _db.all(sql, [routeId], (err, rows) => {
            if (err) {
                console.error(`[DB] Error obteniendo operaciones GraphQL: ${err.message}`);
                reject(err);
            } else {
                resolve(rows || []);
            }
        });
    });
}

// Obtener todas las operaciones GraphQL (incluidas inactivas, para edición)
async function getAllGraphQLOperations(routeId) {
    const sql = `SELECT * FROM graphql_operations
                 WHERE route_id = ?
                 ORDER BY orden ASC`;
    return new Promise((resolve, reject) => {
        _db.all(sql, [routeId], (err, rows) => {
            if (err) {
                console.error(`[DB] Error obteniendo todas las operaciones GraphQL: ${err.message}`);
                reject(err);
            } else {
                resolve(rows || []);
            }
        });
    });
}

// Guardar operaciones GraphQL (reemplaza todas las existentes)
async function saveGraphQLOperations(routeId, operations) {
    // Eliminar existentes
    await new Promise((resolve, reject) => {
        _db.run('DELETE FROM graphql_operations WHERE route_id = ?', [routeId], (err) => {
            if (err) reject(err);
            else resolve();
        });
    });

    // Insertar nuevas
    for (let i = 0; i < operations.length; i++) {
        const op = operations[i];
        await new Promise((resolve, reject) => {
            _db.run(`INSERT INTO graphql_operations
                     (route_id, orden, operationType, operationName, respuesta, activo, useProxy)
                     VALUES (?, ?, ?, ?, ?, ?, ?)`,
                [routeId, i, op.operationType || 'query', op.operationName,
                 op.respuesta || null, op.activo !== false && op.activo !== 0 ? 1 : 0,
                 op.useProxy ? 1 : 0],
                (err) => {
                    if (err) reject(err);
                    else resolve();
                });
        });
    }

    console.log(`[DB] Guardadas ${operations.length} operaciones GraphQL para ruta ${routeId}`);
}

// Eliminar operaciones GraphQL de una ruta
async function deleteGraphQLOperations(routeId) {
    return new Promise((resolve, reject) => {
        _db.run('DELETE FROM graphql_operations WHERE route_id = ?', [routeId], (err) => {
            if (err) reject(err);
            else resolve();
        });
    });
}

// ===== WEBSOCKET MESSAGES FUNCTIONS =====

// Get active websocket messages for a route (ordered)
async function getWebSocketMessages(routeId) {
    const sql = `SELECT * FROM websocket_messages
                 WHERE route_id = ? AND (activo = 1 OR activo IS NULL)
                 ORDER BY orden ASC`;
    return new Promise((resolve, reject) => {
        _db.all(sql, [routeId], (err, rows) => {
            if (err) {
                console.error(`[DB] Error obteniendo mensajes WebSocket: ${err.message}`);
                reject(err);
            } else {
                resolve(rows || []);
            }
        });
    });
}

// Get all websocket messages for a route (including inactive, for edit form)
async function getAllWebSocketMessages(routeId) {
    const sql = `SELECT * FROM websocket_messages WHERE route_id = ? ORDER BY orden ASC`;
    return new Promise((resolve, reject) => {
        _db.all(sql, [routeId], (err, rows) => {
            if (err) {
                console.error(`[DB] Error obteniendo todos los mensajes WebSocket: ${err.message}`);
                reject(err);
            } else {
                resolve(rows || []);
            }
        });
    });
}

// Save websocket messages (replaces all existing)
async function saveWebSocketMessages(routeId, messages) {
    await new Promise((resolve, reject) => {
        _db.run('DELETE FROM websocket_messages WHERE route_id = ?', [routeId], (err) => {
            if (err) reject(err);
            else resolve();
        });
    });

    for (let i = 0; i < messages.length; i++) {
        const m = messages[i];
        await new Promise((resolve, reject) => {
            _db.run(`INSERT INTO websocket_messages
                     (route_id, orden, event_type, match_pattern, is_regex, respuesta, delay, send_interval, activo, nombre)
                     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
                [routeId, i, m.event_type || 'onMessage', m.match_pattern || null,
                 m.is_regex ? 1 : 0, m.respuesta || null, m.delay || 0,
                 m.send_interval || 0, m.activo !== false && m.activo !== 0 ? 1 : 0,
                 m.nombre || null],
                (err) => {
                    if (err) reject(err);
                    else resolve();
                });
        });
    }

    console.log(`[DB] Guardados ${messages.length} mensajes WebSocket para ruta ${routeId}`);
}

// Delete websocket messages for a route
async function deleteWebSocketMessages(routeId) {
    return new Promise((resolve, reject) => {
        _db.run('DELETE FROM websocket_messages WHERE route_id = ?', [routeId], (err) => {
            if (err) reject(err);
            else resolve();
        });
    });
}

// Get all websocket routes (active)
async function getWebSocketRoutes() {
    const sql = `SELECT * FROM rutas WHERE tiporespuesta = 'websocket' AND (activo IS NULL OR activo = 1) ORDER BY orden ASC`;
    return new Promise((resolve, reject) => {
        _db.all(sql, [], (err, rows) => {
            if (err) {
                console.error(`[DB] Error obteniendo rutas WebSocket: ${err.message}`);
                reject(err);
            } else {
                resolve(rows || []);
            }
        });
    });
}

// ===== TOKENS MCP =====

async function getMcpTokens() {
    return new Promise((resolve, reject) => {
        _db.all('SELECT * FROM mcp_tokens ORDER BY created_at DESC', [], (err, rows) => {
            if (err) reject(err);
            else resolve(rows || []);
        });
    });
}

async function createMcpToken(nombre) {
    const crypto = require('crypto');
    const id = crypto.randomUUID();
    // 32 bytes en hex: suficiente para que no se adivine y cómodo de copiar
    const token = crypto.randomBytes(32).toString('hex');
    const createdAt = new Date().toISOString();

    await new Promise((resolve, reject) => {
        _db.run('INSERT INTO mcp_tokens (id, nombre, token, created_at, activo) VALUES (?, ?, ?, ?, 1)',
            [id, nombre, token, createdAt],
            (err) => {
                if (err) reject(err);
                else resolve();
            });
    });

    console.log(`[DB] Token MCP creado: ${nombre}`);
    return { id, nombre, token, created_at: createdAt, last_used_at: null, activo: 1 };
}

async function deleteMcpToken(id) {
    return new Promise((resolve, reject) => {
        _db.run('DELETE FROM mcp_tokens WHERE id = ?', [id], function(err) {
            if (err) reject(err);
            else resolve(this.changes > 0);
        });
    });
}

async function findMcpToken(token) {
    return new Promise((resolve, reject) => {
        _db.get('SELECT * FROM mcp_tokens WHERE token = ? AND (activo IS NULL OR activo = 1)', [token], (err, row) => {
            if (err) reject(err);
            else resolve(row);
        });
    });
}

function touchMcpToken(id) {
    // Sin await: es telemetría de conveniencia, no debe frenar la petición
    _db.run('UPDATE mcp_tokens SET last_used_at = ? WHERE id = ?', [new Date().toISOString(), id], () => {});
}

exports.getMcpTokens = getMcpTokens;
exports.createMcpToken = createMcpToken;
exports.deleteMcpToken = deleteMcpToken;
exports.findMcpToken = findMcpToken;
exports.touchMcpToken = touchMcpToken;

exports.initSql = initSql;
exports.getDatabase = getDatabase;
exports.getRuta = getRuta;
exports.getProxys = getProxys;
exports.getConditionalResponses = getConditionalResponses;
exports.saveConditionalResponses = saveConditionalResponses;
exports.deleteConditionalResponses = deleteConditionalResponses;
exports.getRouteSequence = getRouteSequence;
exports.getAllRouteSequence = getAllRouteSequence;
exports.saveRouteSequence = saveRouteSequence;
exports.getAllTags = getAllTags;
exports.getOrCreateTag = getOrCreateTag;
exports.updateTagColor = updateTagColor;
exports.deleteTag = deleteTag;
exports.getTagUsage = getTagUsage;
exports.updateTag = updateTag;
exports.mergeTags = mergeTags;
exports.TagError = TagError;
exports.getProxyFallbacks = getProxyFallbacks;
exports.getAllProxyFallbacks = getAllProxyFallbacks;
exports.saveProxyFallbacks = saveProxyFallbacks;
exports.deleteProxyFallbacks = deleteProxyFallbacks;
exports.getFallbackConditions = getFallbackConditions;
exports.getAllFallbackConditions = getAllFallbackConditions;
exports.saveFallbackConditions = saveFallbackConditions;
exports.deleteFallbackConditions = deleteFallbackConditions;
exports.getGraphQLOperations = getGraphQLOperations;
exports.getAllGraphQLOperations = getAllGraphQLOperations;
exports.saveGraphQLOperations = saveGraphQLOperations;
exports.deleteGraphQLOperations = deleteGraphQLOperations;
exports.getWebSocketMessages = getWebSocketMessages;
exports.getAllWebSocketMessages = getAllWebSocketMessages;
exports.saveWebSocketMessages = saveWebSocketMessages;
exports.deleteWebSocketMessages = deleteWebSocketMessages;
exports.getWebSocketRoutes = getWebSocketRoutes;