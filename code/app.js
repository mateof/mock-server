#!/usr/bin/env node

// ============================================
// MOCK SERVER - Aplicación Principal
// ============================================

// ===== DEPENDENCIAS =====
const express = require('express');
const path = require('path');
const logger = require('morgan');
const http = require('http');
const expressLayouts = require('express-ejs-layouts');
const cors = require('cors');
const chalk = require('chalk');
const cookieParser = require('cookie-parser');
const i18n = require('i18n');

// ===== SERVICIOS =====
const sqliteService = require('./services/sqlite.service');
const socketService = require('./services/socket.service');
const semaphore = require('./services/semaphore.service');
const autoImportService = require('./services/auto-import.service');
const environmentService = require('./services/environment.service');
const websocketService = require('./services/websocket.service');
const mcpService = require('./services/mcp.service');
const traceService = require('./services/trace.service');
const accessService = require('./services/access.service');
const sandboxService = require('./services/sandbox.service');
const contractService = require('./services/contract.service');
const mocksDirService = require('./services/mocks-dir.service');
const httpsService = require('./services/https.service');

// ===== MIDDLEWARES =====
const routesMiddleware = require('./middlewares/routes.middleware');
const proxyMiddleware = require('./middlewares/proxy.middleware');

// ===== RUTAS =====
const indexRouter = require('./routes/index');
const apiRouter = require('./routes/api');
const apiV1Router = require('./routes/api-v1');
const exportImportRouter = require('./routes/export-import');
const accessRouter = require('./routes/access');

// ============================================
// CONFIGURACIÓN
// ============================================

console.log('[APP] ==========================================');
console.log('[APP]        MOCK SERVER - INICIANDO           ');
console.log('[APP] ==========================================');

const app = express();
const port = process.env.PORT || 3880;
const host = process.env.MOCK_SERVER_HOST || undefined;
const server = http.createServer(app);

// ============================================
// INICIALIZACIÓN DE SERVICIOS
// ============================================

console.log('[APP] Inicializando servicios...');
socketService.init(server);
semaphore.init();
console.log('[APP] Servicios inicializados');

// ============================================
// CONFIGURACIÓN DE EXPRESS
// ============================================

// Motor de vistas
app.set('views', path.join(__dirname, 'views'));
app.set('layout', './layout/layout');
app.set('view engine', 'ejs');

// Variables globales para vistas
app.locals.version = require('./package.json').version;

// ============================================
// CONFIGURACIÓN DE INTERNACIONALIZACIÓN (i18n)
// ============================================

i18n.configure({
  locales: ['es', 'en', 'gl'],
  defaultLocale: 'es',
  directory: path.join(__dirname, 'locales'),
  cookie: 'mock-server-lang',
  queryParameter: 'lang',
  autoReload: true,
  updateFiles: false,
  syncFiles: false,
  objectNotation: true
});

// Middlewares
app.use(cors({ credentials: true, origin: '*' }));
app.use(cookieParser());
app.use(i18n.init);

// Middleware para exponer i18n a las vistas
app.use((req, res, next) => {
  res.locals.__ = res.__;
  res.locals.__n = res.__n;
  res.locals.locale = req.getLocale();
  res.locals.locales = i18n.getLocales();
  next();
});

app.use(expressLayouts);
app.use(logger('dev'));
// Guardamos el cuerpo original tal cual llega. Los parsers consumen el stream,
// así que el proxy ya no puede hacer pipe: sin esto tendría que reconstruirlo
// (y reconstruirlo como JSON rompe formularios y cualquier otro formato).
const keepRawBody = (req, res, buf) => { req.rawBody = buf; };

app.use(express.json({ limit: '50mb', verify: keepRawBody }));
app.use(express.urlencoded({ extended: true, limit: '50mb', verify: keepRawBody }));
app.use(express.static(path.join(__dirname, 'public')));

// Swagger UI se sirve desde el paquete instalado y no desde una CDN: la
// pantalla de documentación es justo la que se abre cuando el servidor corre en
// un CI o en una red sin salida, y ahí una CDN deja la página en blanco
app.use('/vendor/swagger-ui', express.static(
    require('swagger-ui-dist').getAbsoluteFSPath(),
    { maxAge: '1d', index: false }
));

console.log('[APP] Express configurado');

// ============================================
// RUTAS
// ============================================

app.use('/api/access', accessRouter);
app.use(accessService.guardia(indexRouter));

app.use('/', indexRouter);
// La API pública va primero: es un contrato versionado y no puede quedar a
// merced de que el router del panel estrene mañana una ruta que empiece igual
app.use('/api/v1', apiV1Router);
app.use('/api', apiRouter);
app.use('/api', exportImportRouter);

// ============================================
// SERVIDOR MCP
// ============================================
// Va antes del middleware de mocks: si una ruta mock pudiera capturar /mcp,
// la conexión del asistente dejaría de funcionar sin explicación. Por eso
// routes.service también rechaza crear rutas con ese prefijo.

app.post('/mcp', mcpService.authenticate, mcpService.handleRequest);
app.get('/mcp', mcpService.methodNotAllowed);
app.delete('/mcp', mcpService.methodNotAllowed);

console.log('[APP] Rutas registradas');

// ============================================
// MIDDLEWARE DE RUTAS MOCK
// ============================================

// Abre la traza. Va aquí y no antes: las llamadas del panel a /api y las del
// asistente a /mcp no son tráfico simulado y llenarían el log de trazas vacías.
app.use(traceService.middleware);

app.use(routesMiddleware.checkRoute);

// ============================================
// MIDDLEWARE DE PROXY (placeholder)
// Se configura después de inicializar la BD
// ============================================

// Middleware de proxy que se activa después de la inicialización
let proxyHandler = null;
app.use((req, res, next) => {
  if (proxyHandler) {
    return proxyHandler(req, res, next);
  }
  next();
});

// Función para establecer el handler de proxy
app.setProxyHandler = (handler) => {
  proxyHandler = handler;
};

// ============================================
// MANEJO DE ERRORES
// ============================================

// 404 handler
app.use(function (req, res, next) {
  res.status(404).json({ error: 'Not Found', status: 404, path: req.originalUrl });
});

// Error handler
app.use(function (err, req, res, next) {
  console.error(`[APP] ERROR: ${err.message}`);
  const status = err.status || 500;
  res.status(status).json({ error: err.message, status });
});

// ============================================
// INICIO DEL SERVIDOR
// ============================================

server.listen(port, host);

server.on('error', (error) => {
  if (error.syscall !== 'listen') {
    throw error;
  }

  const bind = typeof port === 'string' ? 'Pipe ' + port : 'Port ' + port;

  switch (error.code) {
    case 'EACCES':
      console.error(`[APP] ERROR: ${bind} requiere privilegios elevados`);
      process.exit(1);
      break;
    case 'EADDRINUSE':
      console.error(`[APP] ERROR: ${bind} ya está en uso`);
      process.exit(1);
      break;
    default:
      throw error;
  }
});

server.on('listening', () => {
  const addr = server.address();
  const url = `http://localhost:${addr.port}`;

  console.log('[APP] ==========================================');
  console.log(`[APP]   Servidor escuchando en puerto ${addr.port}`);
  console.log('[APP] ==========================================');
  console.log('');
  console.log(`  ${chalk.bold('Mock Server listo!')}`);
  console.log('');
  console.log(`  ${chalk.dim('→')} Local:   ${chalk.cyan.underline(url)}`);
  console.log('');
});

// ============================================
// INICIALIZACIÓN ASÍNCRONA
// ============================================

(async () => {
  await sandboxService.ready();
  console.log('[APP] Inicializando base de datos...');
  await sqliteService.initSql();
  console.log('[APP] Base de datos inicializada');

  // El entorno activo se carga en memoria: la sustitución corre en el camino
  // de respuesta de cada petición y no puede consultar SQLite cada vez
  await environmentService.recargar();
  await contractService.reload().catch((e) => console.error(`[APP] Contratos: ${e.message}`));

  console.log('[APP] Inicializando servicio de auto-importación...');
  await autoImportService.init(sqliteService);
  console.log('[APP] Servicio de auto-importación inicializado');

  console.log('[APP] Inicializando WebSocket...');
  websocketService.init(server);

  console.log('[APP] Configurando proxy...');
  await proxyMiddleware.configureProxy(app);

  await mocksDirService.start().catch((e) => console.error(`[APP] Carpeta de mocks: ${e.message}`));

  await httpsService.start({
    app,
    host,
    onServer: (servidorSeguro) => {
      socketService.attach(servidorSeguro);
      websocketService.attach(servidorSeguro);
    }
  }).catch((e) => console.error(`[APP] HTTPS: ${e.message}`));

  console.log('[APP] ==========================================');
  console.log('[APP]      MOCK SERVER LISTO PARA USAR         ');
  console.log('[APP] ==========================================');

  // Run auto-import after server is ready
  console.log('[APP] Ejecutando importación automática...');
  await autoImportService.runStartupImport();
  console.log('[APP] Importación automática completada');
})();

// ============================================
// EXPORTS
// ============================================

module.exports = app;
