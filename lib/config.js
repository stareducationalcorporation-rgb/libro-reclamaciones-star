// Configuración del proveedor. Se puede sobrescribir con variables de entorno en Render.
const env = process.env;

module.exports = {
  RAZON_SOCIAL: env.RAZON_SOCIAL || 'RAZÓN SOCIAL DEL COLEGIO S.A.C.',
  NOMBRE_COMERCIAL: env.NOMBRE_COMERCIAL || 'Colegio Star',
  RUC: env.RUC || '20XXXXXXXXX',
  DIRECCION: env.DIRECCION || 'San Juan de Lurigancho, Lima',
  SEDES: (env.SEDES || 'Próceres,Ciruelos I,Ciruelos II,Campoy').split(',').map(s => s.trim()).filter(Boolean),
  PREFIJO_CODIGO: env.PREFIJO_CODIGO || 'LR-STAR',

  MAIL_TO: env.MAIL_TO || 'librodereclamaciones@star.edu.pe',
  MAIL_CC: env.MAIL_CC || '',
  // Hasta verificar star.edu.pe en Resend, usar: "Libro de Reclamaciones <onboarding@resend.dev>"
  MAIL_FROM: env.MAIL_FROM || 'Libro de Reclamaciones Colegio Star <librodereclamaciones@star.edu.pe>',

  SUPABASE_URL: env.SUPABASE_URL || 'https://nxbwcojkumcwkkhxbjtl.supabase.co',
  SUPABASE_SERVICE_ROLE_KEY: env.SUPABASE_SERVICE_ROLE_KEY || '',
  RESEND_API_KEY: env.RESEND_API_KEY || '',

  // Feriados nacionales (yyyy-mm-dd) para calcular los 15 días hábiles. Actualizar cada año.
  FERIADOS: [
    '2026-12-08', '2026-12-09', '2026-12-25',
    '2027-01-01', '2027-03-25', '2027-03-26', '2027-05-01', '2027-06-07', '2027-06-29',
    '2027-07-23', '2027-07-28', '2027-07-29', '2027-08-06', '2027-08-30', '2027-10-08',
    '2027-11-01', '2027-12-08', '2027-12-09', '2027-12-25'
  ]
};
