const express = require('express');
const Catalogo = require('../models/Catalogo');
const Asignacion = require('../models/Asignacion');
const { requiereSesion, requiereRol } = require('../middleware/auth');
const multer = require('multer');
const pdfParse = require('pdf-parse');
const { GRUPO_VALIDO, GRUPO_LIBRE } = require('../utils/grupos');

const router = express.Router();
router.use(requiereSesion);

function normalizar(nombre) {
  return nombre.trim().replace(/\s+/g, ' ').toLocaleLowerCase('es-MX');
}

function normalizarComparacion(nombre) {
  return normalizar(nombre).normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, ' ').trim();
}

function nivelFinal(nombre) {
  return normalizarComparacion(nombre).match(/(?:^|\s)([ivx]+|\d+)$/)?.[1] || '';
}

function distanciaLevenshtein(a, b) {
  const fila = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    let anterior = fila[0]; fila[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const temporal = fila[j];
      fila[j] = Math.min(fila[j] + 1, fila[j - 1] + 1, anterior + (a[i - 1] === b[j - 1] ? 0 : 1));
      anterior = temporal;
    }
  }
  return fila[b.length];
}

function sonMateriasSimilares(a, b) {
  const na = normalizarComparacion(a), nb = normalizarComparacion(b);
  if (!na || !nb) return false;
  if (na === nb) return normalizar(a) !== normalizar(b);
  const nivelA = nivelFinal(a), nivelB = nivelFinal(b);
  if (nivelA && nivelB && nivelA !== nivelB) return false;
  return 1 - distanciaLevenshtein(na, nb) / Math.max(na.length, nb.length) >= 0.84;
}

const uploadPdf = multer({
  storage: multer.memoryStorage(),
  limits: { files: 1, fileSize: 5 * 1024 * 1024 },
  fileFilter: (req, file, cb) => cb(null, file.mimetype === 'application/pdf' || /\.pdf$/i.test(file.originalname))
});

const MATERIAS_COMPLETAS = {
  'Com Hab Dig': 'Comunicación y Habilidades Digitales',
  'Hab Soc Man Conf': 'Habilidades Socioemocionales y Manejo de Conflictos',
  'Elect Analog Pot': 'Electrónica Analógica y de Potencia',
  'Des Pens TD': 'Desarrollo del Pensamiento y Toma de Decisiones',
  'Sis Neum Hid': 'Sistemas Neumáticos e Hidráulicos',
  'Est Prop Mat': 'Estructura y Propiedades de los Materiales',
  'Est Pro Mat': 'Estructura y Propiedad de los Materiales',
  'Sis Hid y Ne': 'Sistemas Hidráulicos y Neumáticos',
  'CLP': 'Controladores Lógicos Programables',
  'LEAD': 'Liderazgo de Equipos de Alto Desempeño',
  'Imp Sist Aut': 'Implementación de Sistemas Automatizados'
};

function esIngles(materia) {
  return /^ingl[eé]s\s+(?:[ivx]+|\d+)$/i.test(materia.trim());
}

async function extraerHorarioPdf(buffer) {
  const filas = [];
  let grupo = '';
  await pdfParse(buffer, {
    pagerender: async (page) => {
      const contenido = await page.getTextContent();
      const items = contenido.items.map(item => ({
        texto: item.str.trim(), x: item.transform[4], y: item.transform[5]
      })).filter(item => item.texto);

      if (!grupo) {
        grupo = items.map(i => i.texto.toUpperCase()).find(t => GRUPO_VALIDO.test(t)) || '';
      }
      const encabezadoProfesor = items.find(i => i.texto === 'Profesores');
      const encabezadoMateria = items.find(i => i.texto === 'Materias');
      if (!encabezadoProfesor || !encabezadoMateria) return '';

      const candidatos = items.filter(i => i.y < encabezadoProfesor.y - 2 && i.x > 90);
      const filasPagina = new Map();
      for (const item of candidatos) {
        const clave = Math.round(item.y * 2) / 2;
        if (!filasPagina.has(clave)) filasPagina.set(clave, []);
        filasPagina.get(clave).push(item);
      }
      for (const itemsFila of filasPagina.values()) {
        if (itemsFila.length < 2) continue;
        const profesorItem = [...itemsFila].sort((a, b) =>
          Math.abs(a.x - encabezadoProfesor.x) - Math.abs(b.x - encabezadoProfesor.x)
        )[0];
        const materiaItem = [...itemsFila].filter(i => i !== profesorItem).sort((a, b) =>
          Math.abs(a.x - encabezadoMateria.x) - Math.abs(b.x - encabezadoMateria.x)
        )[0];
        if (profesorItem && materiaItem) filas.push({ profesorItem, materiaItem });
      }
      return '';
    }
  });

  if (!grupo) throw new Error('No se encontró un código de grupo válido en el PDF.');
  const registros = [];
  let profesorAnterior = '';
  for (const { profesorItem, materiaItem } of filas.sort((a, b) => b.profesorItem.y - a.profesorItem.y)) {
    let profesor = profesorItem.texto;
    if (/^['’]{2}$/.test(profesor.replace(/\s/g, ''))) profesor = profesorAnterior;
    if (!profesor) continue;
    profesor = profesor.replace(/\s*\([^)]+\)\s*$/, '').trim();
    profesorAnterior = profesor;

    const materiaOriginal = materiaItem.texto;
    const abreviatura = materiaOriginal.match(/\(([^)]+)\)\s*$/)?.[1];
    const materia = (abreviatura && MATERIAS_COMPLETAS[abreviatura]) ||
      materiaOriginal.replace(/\s*\([^)]+\)\s*$/, '').trim();
    if (!materia || esIngles(materia)) continue;
    registros.push({ grupo, profesor, materia });
  }
  if (!registros.length) throw new Error('No se encontraron profesores y materias en la tabla final del PDF.');
  return { grupo, registros };
}

function validarAsignacion(registro) {
  const grupo = String(registro.grupo || '').trim().toUpperCase();
  const profesor = String(registro.profesor || '').trim().replace(/\s+/g, ' ');
  const materia = String(registro.materia || '').trim().replace(/\s+/g, ' ');
  if (!GRUPO_LIBRE.test(grupo)) throw new Error(`Grupo inválido: ${grupo || '(vacío)'}.`);
  if (!profesor || profesor.length > 100) throw new Error('Revisa el nombre del profesor.');
  if (!materia || materia.length > 100 || esIngles(materia)) throw new Error('Revisa el nombre de la materia. Inglés no se puede importar.');
  return { grupo, profesor, materia, materiaNormalizada: normalizar(materia), actualizadoEn: new Date() };
}

async function asegurarCatalogos({ grupo, profesor, materia }) {
  await Catalogo.findOneAndUpdate(
    { tipo: 'materia', nombreNormalizado: normalizar(materia) },
    { $setOnInsert: { tipo: 'materia', nombre: materia, nombreNormalizado: normalizar(materia) }, $addToSet: { grupos: grupo } },
    { upsert: true }
  );
  await Catalogo.findOneAndUpdate(
    { tipo: 'profesor', nombreNormalizado: normalizar(profesor) },
    { $setOnInsert: { tipo: 'profesor', nombre: profesor, nombreNormalizado: normalizar(profesor), grupos: [] } },
    { upsert: true }
  );
}

async function reconstruirCatalogos() {
  const vigentes = await Asignacion.find({});
  await Catalogo.deleteMany({});
  for (const asignacion of vigentes) await asegurarCatalogos(asignacion);
}

async function buscarMateriaSimilar(registro, excluirId = null) {
  const filtro = { grupo: registro.grupo };
  if (excluirId) filtro._id = { $ne: excluirId };
  const existentes = await Asignacion.find(filtro, { materia: 1, profesor: 1, grupo: 1 });
  return existentes.find(item => sonMateriasSimilares(registro.materia, item.materia));
}

router.post('/importar-pdf', requiereRol('admin'), uploadPdf.single('archivo'), async (req, res) => {
  if (!req.file) return res.status(400).json({ error: 'Selecciona un solo archivo PDF.' });
  try {
    res.json(await extraerHorarioPdf(req.file.buffer));
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

router.get('/asignaciones', requiereRol('admin', 'admin_lectura'), async (req, res) => {
  const registros = await Asignacion.find({}).sort({ grupo: 1, materia: 1 }).lean();
  if (req.query.agrupar !== 'grupo') return res.json(registros);

  const grupos = new Map();
  for (const registro of registros) {
    if (!grupos.has(registro.grupo)) grupos.set(registro.grupo, []);
    grupos.get(registro.grupo).push(registro);
  }
  res.json(Array.from(grupos, ([grupo, materias]) => ({ grupo, materias })));
});

router.post('/asignaciones', requiereRol('admin'), async (req, res) => {
  const entrada = Array.isArray(req.body.registros) ? req.body.registros : [];
  if (!entrada.length || entrada.length > 40) return res.status(400).json({ error: 'La importación debe contener entre 1 y 40 registros.' });
  let registros;
  try { registros = entrada.map(validarAsignacion); }
  catch (err) { return res.status(400).json({ error: err.message }); }
  for (let i = 0; i < registros.length; i++) {
    const similarInterna = registros.slice(i + 1).find(otra =>
      otra.grupo === registros[i].grupo && sonMateriasSimilares(registros[i].materia, otra.materia)
    );
    if (similarInterna) return res.status(400).json({
      error: `El archivo contiene materias muy parecidas: “${registros[i].materia}” y “${similarInterna.materia}”.`
    });
  }

  // Al reimportar un horario, sustituye las asignaciones anteriores de esos
  // grupos. Esto evita conservar filas viejas o campos cruzados de otro formato.
  const reemplazarGrupos = req.body.reemplazarGrupos === true;
  if (!reemplazarGrupos) {
    for (const registro of registros) {
      const similar = await buscarMateriaSimilar(registro);
      if (similar) return res.status(409).json({
        error: `La materia se parece a “${similar.materia}”, ya registrada para ${similar.grupo}. Revisa el nombre.`,
        similar
      });
    }
  }
  if (reemplazarGrupos) {
    const grupos = [...new Set(registros.map(registro => registro.grupo))];
    await Asignacion.deleteMany({ grupo: { $in: grupos } });
  }

  for (const registro of registros) {
    await asegurarCatalogos(registro);
    await Asignacion.findOneAndUpdate(
      { grupo: registro.grupo, materiaNormalizada: registro.materiaNormalizada },
      registro,
      { upsert: true, new: true, setDefaultsOnInsert: true }
    );
  }

  // El catálogo es una vista auxiliar. Después de sustituir horarios se
  // reconstruye desde las asignaciones vigentes para retirar valores cruzados.
  if (reemplazarGrupos) {
    await reconstruirCatalogos();
  }
  res.json({ ok: true, guardados: registros.length });
});

router.put('/asignaciones/:id', requiereRol('admin'), async (req, res) => {
  let registro;
  try { registro = validarAsignacion(req.body); }
  catch (err) { return res.status(400).json({ error: err.message }); }
  const duplicada = await Asignacion.findOne({
    _id: { $ne: req.params.id }, grupo: registro.grupo, materiaNormalizada: registro.materiaNormalizada
  });
  if (duplicada) return res.status(409).json({ error: 'Esa materia ya está registrada para el mismo grupo.' });
  const similar = await buscarMateriaSimilar(registro, req.params.id);
  if (similar) return res.status(409).json({
    error: `La materia se parece a “${similar.materia}”, ya registrada para ${similar.grupo}. Revisa el nombre.`,
    similar
  });
  await asegurarCatalogos(registro);
  const actualizado = await Asignacion.findByIdAndUpdate(req.params.id, registro, { new: true, runValidators: true });
  if (!actualizado) return res.status(404).json({ error: 'La asignación ya no existe.' });
  res.json(actualizado);
});

router.delete('/asignaciones/:id', requiereRol('admin'), async (req, res) => {
  const eliminada = await Asignacion.findByIdAndDelete(req.params.id);
  if (!eliminada) return res.status(404).json({ error: 'La asignación ya no existe.' });
  await reconstruirCatalogos();
  res.json({ ok: true });
});

// Cualquier usuario autenticado necesita consultar estas opciones al registrar.
// Todos los alumnos reciben la lista completa (materias y profesores de todos los grupos).
router.get('/', async (req, res) => {
  const asignaciones = req.usuario.rol === 'alumno'
    ? await Asignacion.find({}, { grupo: 1, materia: 1, profesor: 1 }).sort({ materia: 1 })
    : [];
  const elementos = await Catalogo.find({}).sort({ tipo: 1, nombre: 1 });
  res.json({
    materias: elementos.filter(e => e.tipo === 'materia'),
    profesores: elementos.filter(e => e.tipo === 'profesor'),
    asignaciones
  });
});

module.exports = router;
// Se expone para las pruebas automáticas del importador sin abrir el servidor.
module.exports.extraerHorarioPdf = extraerHorarioPdf;
module.exports.sonMateriasSimilares = sonMateriasSimilares;
