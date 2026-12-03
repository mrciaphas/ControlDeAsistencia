const PREFIJOS_GRUPO = [
  'SMW', 'ATW', 'ATWX', 'IMTW', 'RBM', 'RMBX',
  'SMM', 'ATM', 'ETSM', 'IEDM', 'IERM', 'IMTM'
];

const GRUPO_VALIDO = new RegExp(`^(?:${PREFIJOS_GRUPO.join('|')})[1-6][1-9]$`);

// Altas manuales (usuarios y materias): cualquier grupo de 1 a 10 letras, números, espacios o guiones.
// GRUPO_VALIDO se queda solo para encontrar el grupo dentro del PDF de horarios.
const GRUPO_LIBRE = /^[\p{L}\p{N} -]{1,10}$/u;

module.exports = { PREFIJOS_GRUPO, GRUPO_VALIDO, GRUPO_LIBRE };
