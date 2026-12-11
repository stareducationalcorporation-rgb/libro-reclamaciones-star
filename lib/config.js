// Variables de entorno. Los datos del colegio (razón social, RUC, sedes, feriados)
// viven en Supabase: tablas proveedor, sedes y feriados.
const env = process.env;

function parseUsuarios(txt) {
  // ADMIN_USERS="Nombre Apellido:clave,Otra Persona:clave2"
  const m = new Map();
  String(txt || '').split(',').map(s => s.trim()).filter(Boolean).forEach(par => {
    const i = par.lastIndexOf(':');
    if (i > 0) m.set(par.slice(0, i).trim(), par.slice(i + 1));
  });
  return m;
}

module.exports = {
  SUPABASE_URL: env.SUPABASE_URL || 'https://nxbwcojkumcwkkhxbjtl.supabase.co',
  SUPABASE_SERVICE_ROLE_KEY: env.SUPABASE_SERVICE_ROLE_KEY || '',
  RESEND_API_KEY: env.RESEND_API_KEY || '',
  // Webhook de Make que envía por Gmail (Google Workspace). Si está definido, se usa en vez de Resend.
  MAIL_WEBHOOK_URL: env.MAIL_WEBHOOK_URL || '',
  MAIL_TO: env.MAIL_TO || 'librodereclamaciones@star.edu.pe',
  MAIL_CC: env.MAIL_CC || '',
  // Hasta verificar star.edu.pe en Resend: "Libro de Reclamaciones <onboarding@resend.dev>"
  MAIL_FROM: env.MAIL_FROM || 'Libro de Reclamaciones Colegio Star <librodereclamaciones@star.edu.pe>',
  ADMIN_USERS: parseUsuarios(env.ADMIN_USERS)
};
