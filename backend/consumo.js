// Medición del consumo de datos para el dashboard.
//
// Dos fuentes:
//  1. API (Node): bytes reales que entran y salen de cada conexión TCP de los
//     clientes (incluye encabezados HTTP), agrupados por la IP del cliente.
//  2. MongoDB: contadores del propio servidor de base de datos
//     (serverStatus.network y opcounters), leídos con un usuario de solo monitoreo.
//
// Cada segundo se toma una muestra, se guarda en memoria (últimos 5 min para las
// gráficas) y se agrega una fila al CSV de esta sesión en backend/consumo/.

const os = require('node:os');
const fs = require('node:fs');
const path = require('node:path');
const express = require('express');
const mongoose = require('mongoose');

const INTERVALO_MS = 1000;
const MUESTRAS_EN_MEMORIA = 300;
const ACTIVO_MS = 60 * 1000;

// Secciones grandes de serverStatus que no usamos: pedirlas inflaría el propio
// tráfico del monitoreo hacia MongoDB.
const SIN_SECCIONES = Object.fromEntries([
  'asserts', 'catalogStats', 'collectionCatalog', 'defaultRWConcern', 'electionMetrics',
  'extra_info', 'featureCompatibilityVersion', 'flowControl', 'globalLock', 'indexBulkBuilder',
  'indexStats', 'locks', 'logicalSessionRecordCache', 'mem', 'metrics', 'mirroredReads',
  'opLatencies', 'opWorkingTime', 'oplogTruncation', 'planCache', 'queryAnalyzers', 'queues',
  'readConcernCounters', 'readPreferenceCounters', 'repl', 'security', 'shardingStatistics',
  'storageEngine', 'tcmalloc', 'transactions', 'twoPhaseCommitCoordinator', 'wiredTiger',
  'admission', 'health', 'querySettings', 'serverlessMetrics', 'spillWiredTiger',
  'changeStreamPreImages', 'encryptionAtRest', 'internalTransactions', 'ingressSessionEstablishmentQueues'
].map(seccion => [seccion, 0]));

const clientes = new Map(); // ip -> acumulados de ese cliente
const sockets = new Map();  // socket -> { ip, r, w } bytes ya contados
const historial = [];
const inicio = Date.now();
let monitor = null;
let nombreBd = '';
let anterior = null;
let ultima = null;
let errorMongo = '';
let archivoCsv = '';
let puertoApi = 3000;

function cliente(ip) {
  if (!clientes.has(ip)) {
    clientes.set(ip, { ip, usuario: '', peticiones: 0, rx: 0, tx: 0, rxSeg: 0, txSeg: 0, rxPrev: 0, txPrev: 0, ultimo: 0, ultimaRuta: '' });
  }
  return clientes.get(ip);
}

function direccionesLocales() {
  const lista = [];
  for (const [nombre, dirs] of Object.entries(os.networkInterfaces())) {
    // Los adaptadores de VMware/WSL/Hyper-V no son la red donde están los clientes.
    if (/vmware|virtualbox|vethernet|wsl|loopback|bluetooth/i.test(nombre)) continue;
    for (const d of dirs || []) {
      if (d.family === 'IPv4' && !d.internal && !d.address.startsWith('169.254.')) {
        lista.push({ nombre, ip: d.address });
      }
    }
  }
  return lista;
}

function medirSockets(servidor) {
  servidor.on('connection', (socket) => {
    sockets.set(socket, { ip: socket.remoteAddress || '?', r: 0, w: 0 });
    socket.on('close', () => { contarBytes(socket); sockets.delete(socket); });
  });
}

function contarBytes(socket) {
  const visto = sockets.get(socket);
  if (!visto) return;
  const c = cliente(visto.ip);
  c.rx += socket.bytesRead - visto.r;
  c.tx += socket.bytesWritten - visto.w;
  visto.r = socket.bytesRead;
  visto.w = socket.bytesWritten;
}

function contarPeticiones(req, res, next) {
  res.on('finish', () => {
    const c = cliente(req.socket.remoteAddress || '?');
    c.peticiones++;
    c.ultimo = Date.now();
    c.ultimaRuta = `${req.method} ${req.originalUrl.split('?')[0]}`;
    if (req.usuario) c.usuario = req.usuario.matricula;
    else if (req.originalUrl === '/auth/login' && res.statusCode === 200) {
      c.usuario = String(req.body.matricula).trim().toLowerCase();
    }
  });
  next();
}

async function leerCrudo() {
  const st = await monitor.db.admin().command({ serverStatus: 1, ...SIN_SECCIONES });
  const bd = await monitor.getClient().db(nombreBd).stats();
  const o = st.opcounters;
  lecturas++;
  return {
    rx: Number(st.network.bytesIn),
    tx: Number(st.network.bytesOut),
    ops: Number(o.insert) + Number(o.query) + Number(o.update) + Number(o.delete) + Number(o.getmore) + Number(o.command),
    escrituras: Number(o.insert) + Number(o.update) + Number(o.delete),
    conexiones: Number(st.connections.current),
    documentos: Number(bd.objects),
    tamanoDatos: Number(bd.dataSize),
    tamanoDisco: Number(bd.storageSize) + Number(bd.indexSize)
  };
}

// Cada lectura de estadísticas también es tráfico hacia MongoDB (~1 KB de ida y
// ~3 KB de vuelta). Se mide al arrancar (lecturas seguidas, la menor diferencia)
// y se descuenta, para que las gráficas muestren solo el tráfico de la aplicación.
let lecturas = 0;
let base = null;
let propio = null;
async function calibrar() {
  const l = [];
  for (let i = 0; i < 4; i++) l.push(await leerCrudo());
  const menor = k => Math.min(...l.slice(1).map((x, i) => x[k] - l[i][k]));
  propio = { rx: menor('rx'), tx: menor('tx'), ops: menor('ops') };
  base = { ...l[3], lecturas };
}

let acumulado = { rx: 0, tx: 0, ops: 0, escrituras: 0 }; // totales de antes de un reinicio de MongoDB
let ultimoTotal = acumulado;
let crudoAnterior = null;
async function leerMongo() {
  const c = await leerCrudo();
  if (c.rx < (crudoAnterior || base).rx) {
    // MongoDB se reinició y sus contadores volvieron a 0: se sigue sumando desde lo que ya había.
    acumulado = ultimoTotal;
    base = { ...c, lecturas };
  }
  const n = lecturas - base.lecturas;
  ultimoTotal = {
    rx: acumulado.rx + c.rx - base.rx - n * propio.rx,
    tx: acumulado.tx + c.tx - base.tx - n * propio.tx,
    ops: acumulado.ops + c.ops - base.ops - n * propio.ops,
    escrituras: acumulado.escrituras + c.escrituras - base.escrituras
  };
  crudoAnterior = c;
  return { ...c, ...ultimoTotal };
}

async function muestrear() {
  for (const socket of sockets.keys()) contarBytes(socket);
  const t = Date.now();
  const api = { rx: 0, tx: 0, peticiones: 0 };
  for (const c of clientes.values()) {
    api.rx += c.rx; api.tx += c.tx; api.peticiones += c.peticiones;
  }

  let mongo = null;
  try {
    mongo = await leerMongo();
    errorMongo = '';
  } catch (err) {
    errorMongo = err.message;
  }

  const muestra = { t, api, mongo };
  if (anterior) {
    const dt = (t - anterior.t) / 1000;
    const vel = (a, b) => Math.max(0, (a - b) / dt);
    const fila = {
      t,
      apiRx: vel(api.rx, anterior.api.rx),
      apiTx: vel(api.tx, anterior.api.tx),
      apiPet: vel(api.peticiones, anterior.api.peticiones),
      mongoRx: null, mongoTx: null, mongoOps: null,
      conexiones: mongo?.conexiones ?? null,
      clientesActivos: [...clientes.values()].filter(c => t - c.ultimo < ACTIVO_MS).length
    };
    if (mongo && anterior.mongo) {
      fila.mongoRx = vel(mongo.rx, anterior.mongo.rx);
      fila.mongoTx = vel(mongo.tx, anterior.mongo.tx);
      fila.mongoOps = vel(mongo.ops, anterior.mongo.ops);
    }
    for (const c of clientes.values()) {
      c.rxSeg = vel(c.rx, c.rxPrev);
      c.txSeg = vel(c.tx, c.txPrev);
      c.rxPrev = c.rx;
      c.txPrev = c.tx;
    }
    historial.push(fila);
    if (historial.length > MUESTRAS_EN_MEMORIA) historial.shift();
    escribirCsv(fila, muestra);
  }
  anterior = muestra.mongo || !anterior ? muestra : { ...muestra, mongo: anterior.mongo };
  ultima = muestra;
  setTimeout(muestrear, Math.max(0, INTERVALO_MS - (Date.now() - t)));
}

const COLUMNAS = [
  'fecha_hora', 'segundos', 'api_recibido_Bps', 'api_enviado_Bps', 'api_peticiones_s',
  'mongo_entrada_Bps', 'mongo_salida_Bps', 'mongo_operaciones_s', 'mongo_conexiones',
  'clientes_activos', 'api_recibido_total_B', 'api_enviado_total_B',
  'mongo_entrada_total_B', 'mongo_salida_total_B', 'bd_documentos', 'bd_tamano_datos_B'
];

function escribirCsv(fila, muestra) {
  const m = muestra.mongo;
  const redondear = v => (v === null || v === undefined ? '' : Math.round(v * 10) / 10);
  const valores = [
    new Date(fila.t).toLocaleString('sv-SE'), ((fila.t - inicio) / 1000).toFixed(1),
    redondear(fila.apiRx), redondear(fila.apiTx), redondear(fila.apiPet),
    redondear(fila.mongoRx), redondear(fila.mongoTx), redondear(fila.mongoOps), m?.conexiones ?? '',
    fila.clientesActivos, muestra.api.rx, muestra.api.tx,
    m?.rx ?? '', m?.tx ?? '', m?.documentos ?? '', m?.tamanoDatos ?? ''
  ];
  fs.appendFileSync(archivoCsv, valores.join(',') + '\n');
}

function csvClientes() {
  const filas = [['ip', 'usuario', 'peticiones', 'recibido_B', 'enviado_B', 'ultima_actividad', 'ultima_ruta']];
  for (const c of clientes.values()) {
    filas.push([c.ip, c.usuario, c.peticiones, c.rx, c.tx,
      c.ultimo ? new Date(c.ultimo).toLocaleString('sv-SE') : '', c.ultimaRuta]);
  }
  return filas.map(f => f.map(v => `"${String(v).replace(/"/g, '""')}"`).join(',')).join('\n') + '\n';
}

function datos() {
  const ahora = Date.now();
  return {
    ahora,
    inicio,
    urls: direccionesLocales().map(({ nombre, ip }) => ({ nombre, url: `http://${ip}:${puertoApi}` })),
    errorMongo,
    baseDeDatos: nombreBd,
    monitoreoPorMuestra: propio,
    archivoCsv: path.basename(archivoCsv),
    totales: ultima && {
      api: ultima.api,
      mongo: ultima.mongo
    },
    historial,
    clientes: [...clientes.values()]
      .sort((a, b) => b.ultimo - a.ultimo)
      .map(({ rxPrev, txPrev, ...c }) => ({ ...c, activo: ahora - c.ultimo < ACTIVO_MS }))
  };
}

async function iniciarDashboard(puerto, puertoDeLaApi) {
  puertoApi = puertoDeLaApi;
  if (!process.env.MONITOR_URI) throw new Error('Falta MONITOR_URI en backend/.env');
  // Espera corta: si MongoDB se cae, la muestra de la API no se queda congelada esperándolo.
  monitor = await mongoose.createConnection(process.env.MONITOR_URI, { serverSelectionTimeoutMS: 800 }).asPromise();
  nombreBd = mongoose.connection.db.databaseName;

  const carpeta = path.join(__dirname, 'consumo');
  fs.mkdirSync(carpeta, { recursive: true });
  const sello = new Date().toLocaleString('sv-SE').replace(/[: ]/g, '-');
  archivoCsv = path.join(carpeta, `consumo_${sello}.csv`);
  fs.writeFileSync(archivoCsv, COLUMNAS.join(',') + '\n');
  await calibrar();
  muestrear();

  const panel = express();
  panel.use(express.static(path.join(__dirname, 'dashboard')));
  panel.get('/datos', (req, res) => res.json(datos()));
  panel.get('/consumo.csv', (req, res) => res.download(archivoCsv));
  panel.get('/clientes.csv', (req, res) => {
    res.attachment(`clientes_${path.basename(archivoCsv, '.csv').replace('consumo_', '')}.csv`);
    res.type('text/csv').send(csvClientes());
  });

  // shortcut: el dashboard solo se abre desde esta laptop; para verlo en otra
  // computadora, poner DASHBOARD_HOST=0.0.0.0 en backend/.env (queda sin contraseña).
  const host = process.env.DASHBOARD_HOST || '127.0.0.1';
  await new Promise(resolve => panel.listen(puerto, host, resolve));
  console.log(`✓ Dashboard de consumo: http://127.0.0.1:${puerto}`);
  console.log(`✓ Reporte CSV de esta sesión: backend/consumo/${path.basename(archivoCsv)}`);
}

module.exports = { contarPeticiones, medirSockets, iniciarDashboard, direccionesLocales };
