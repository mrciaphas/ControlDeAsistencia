const path = require('node:path');
require('dotenv').config({ path: path.join(__dirname, '.env') });
const express = require('express');
const conectarDB = require('./db');
const consumo = require('./consumo');

const authRoutes = require('./routes/auth');
const usuarioRoutes = require('./routes/usuarios');
const registroRoutes = require('./routes/registros');
const accesoRoutes = require('./routes/accesos');
const catalogoRoutes = require('./routes/catalogos');

const app = express();
// Actívalo solo cuando el servicio reciba todas las peticiones por un proxy de confianza.
if (process.env.TRUST_SINGLE_PROXY === 'true') {
  app.set('trust proxy', 1);
}

// Cuenta peticiones por cliente para el dashboard (los bytes se miden en el socket).
app.use(consumo.contarPeticiones);

// Límite alto porque las fotos de evidencia viajan como base64 dentro del JSON.
app.use(express.json({ limit: '5mb' }));
// Express 5 deja req.body sin definir si la petición no trae JSON; las rutas esperan un objeto.
app.use((req, res, next) => { req.body ??= {}; next(); });

// La página y la API salen del mismo servidor (mismo origen): no hace falta CORS.
app.use(express.static(path.join(__dirname, '..', 'docs')));

app.use('/auth', authRoutes);
app.use('/usuarios', usuarioRoutes);
app.use('/registros', registroRoutes);
app.use('/accesos', accesoRoutes);
app.use('/catalogos', catalogoRoutes);

// Cualquier error de una ruta (también de las async, desde Express 5) cae aquí en vez de tumbar el proceso.
app.use((err, req, res, next) => {
  if (err.type === 'entity.too.large') {
    return res.status(413).json({ error: 'La foto es demasiado grande (máximo 5 MB por envío).' });
  }
  if (err.name === 'CastError') {
    return res.status(404).json({ error: 'No existe ese registro.' });
  }
  if (/ServerSelection|MongoNetwork/.test(err.name) || /buffering timed out/.test(err.message)) {
    return res.status(503).json({ error: 'La base de datos no responde. Revisa que la ventana de MongoDB esté abierta.' });
  }
  if (err.status >= 400 && err.status < 500) {
    return res.status(err.status).json({ error: 'Petición inválida.' });
  }
  console.error(err);
  res.status(500).json({ error: 'Error interno del servidor.' });
});

const PORT = Number(process.env.PORT) || 3000;
const PORT_DASHBOARD = Number(process.env.PORT_DASHBOARD) || 3001;

conectarDB()
  .then(async () => {
    const servidor = app.listen(PORT, '0.0.0.0', (err) => {
      // Express 5 avisa aquí si el puerto está ocupado; sin esto, una segunda copia seguía viva midiendo MongoDB.
      if (err) {
        console.error(`El puerto ${PORT} ya está en uso: ¿ya hay otra ventana del servidor abierta? Cierro esta.`);
        process.exit(1);
      }
      console.log(`✓ API y página en el puerto ${PORT}. Los clientes abren:`);
      for (const { nombre, ip } of consumo.direccionesLocales()) {
        console.log(`    http://${ip}:${PORT}    (${nombre})`);
      }
    });
    consumo.medirSockets(servidor);
    await consumo.iniciarDashboard(PORT_DASHBOARD, PORT);
  })
  .catch((err) => {
    console.error('No se pudo conectar a MongoDB:', err.message);
    console.error('¿Está abierta la ventana de MongoDB? (iniciar.bat la abre)');
    process.exit(1);
  });
