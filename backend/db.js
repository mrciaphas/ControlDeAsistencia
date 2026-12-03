const mongoose = require('mongoose');

async function conectarDB() {
  const uri = process.env.MONGODB_URI;
  if (!uri) {
    throw new Error('Falta MONGODB_URI en las variables de entorno (.env)');
  }
  // 5 s por intento: si MongoDB se cae a media práctica, la app avisa rápido en vez de esperar 30 s.
  // Al arrancar se reintenta, porque iniciar.bat abre MongoDB y la API casi al mismo tiempo.
  for (let intento = 1; ; intento++) {
    try {
      await mongoose.connect(uri, { serverSelectionTimeoutMS: 5000 });
      break;
    } catch (err) {
      if (intento >= 6) throw err;
      console.log('Esperando a MongoDB...');
    }
  }
  console.log('✓ Conectado a MongoDB');
}

module.exports = conectarDB;
