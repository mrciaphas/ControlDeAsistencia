const express = require('express');
const bcrypt = require('bcryptjs');
const Usuario = require('../models/Usuario');
const { requiereSesion, requiereRol } = require('../middleware/auth');
const { GRUPO_LIBRE } = require('../utils/grupos');
const { passwordValida, mensajePassword } = require('../utils/password');

const router = express.Router();

// Solo letras y números para la matrícula: evita ids raros en Mongo
// (nada de "/", comillas, etc. que rompían cosas o permitían inyección de HTML).
const MATRICULA_VALIDA = /^[a-z0-9]{1,20}$/;

router.use(requiereSesion);

// GET /usuarios — directorio del panel administrativo
router.get('/', requiereRol('admin', 'admin_lectura'), async (req, res) => {
  const usuarios = await Usuario.find({}, { passwordHash: 0 }).sort({ creadoEn: -1 });
  res.json(usuarios);
});

// POST /usuarios  — solo admin (admin_lectura NO puede dar de alta)
router.post('/', requiereRol('admin'), async (req, res) => {
  const matricula = (req.body.matricula || '').trim().toLowerCase();
  const nombre = (req.body.nombre || '').trim();
  const grupo = (req.body.grupo || '').trim().toUpperCase();
  const rol = req.body.rol;
  const passwordTemp = req.body.passwordTemp || '';

  if (!matricula || !nombre || !passwordTemp) {
    return res.status(400).json({ error: 'Ingresa matrícula, nombre y contraseña temporal.' });
  }
  if (!MATRICULA_VALIDA.test(matricula)) {
    return res.status(400).json({ error: 'La matrícula solo puede tener letras y números (1-20 caracteres).' });
  }
  if (!['alumno', 'admin', 'admin_lectura'].includes(rol)) {
    return res.status(400).json({ error: 'Rol inválido.' });
  }
  if (rol === 'alumno' && !GRUPO_LIBRE.test(grupo)) {
    return res.status(400).json({ error: 'Escribe el grupo del alumno (hasta 10 letras, números, espacios o guiones).' });
  }
  if (!passwordValida(passwordTemp)) {
    return res.status(400).json({ error: mensajePassword });
  }

  const yaExiste = await Usuario.findById(matricula);
  if (yaExiste) {
    return res.status(409).json({ error: 'Esa matrícula ya tiene cuenta.' });
  }

  const passwordHash = await bcrypt.hash(passwordTemp, 10);
  await Usuario.create({
    _id: matricula,
    nombre, grupo, rol, passwordHash,
    debeCambiarPassword: true
  });

  res.status(201).json({ ok: true });
});

// DELETE /usuarios/:matricula — solo admin
router.delete('/:matricula', requiereRol('admin'), async (req, res) => {
  const matricula = req.params.matricula.toLowerCase();
  if (matricula === req.usuario.matricula) {
    return res.status(400).json({ error: 'No puedes eliminar tu propia cuenta desde aquí.' });
  }
  await Usuario.findByIdAndDelete(matricula);
  res.json({ ok: true });
});

module.exports = router;
