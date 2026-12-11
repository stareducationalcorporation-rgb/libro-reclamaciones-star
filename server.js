const express = require('express');
const path = require('path');
const crypto = require('crypto');
const { createClient } = require('@supabase/supabase-js');
const { Resend } = require('resend');
const CFG = require('./lib/config');
const { hojaHtml, hojaPdf, esc } = require('./lib/hoja');

const app = express();
app.set('trust proxy', 1);
app.disable('x-powered-by');
app.use(express.json({ limit: '50kb' }));
app.use((req, res, next) => {
  res.set({ 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'same-origin' });
  next();
});

const db = CFG.SUPABASE_SERVICE_ROLE_KEY
  ? createClient(CFG.SUPABASE_URL, CFG.SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false } })
  : null;
const resend = CFG.RESEND_API_KEY ? new Resend(CFG.RESEND_API_KEY) : null;

// ---------------------------------------------------------------------
// Datos del proveedor y catálogos (desde Supabase, caché de 60 s)
// ---------------------------------------------------------------------
let cache = { t: 0, data: null };
async function catalogos() {
  if (cache.data && Date.now() - cache.t < 60000) return cache.data;
  const [prov, sedes, docs, estados, cats, areas] = await Promise.all([
    db.from('proveedor').select('*').eq('id', 1).single(),
    db.from('sedes').select('id,nombre').eq('activa', true).order('orden'),
    db.from('tipos_documento').select('codigo,nombre').order('orden'),
    db.from('estados_reclamacion').select('codigo,nombre,es_final').order('orden'),
    db.from('categorias').select('id,nombre').eq('activa', true).order('nombre'),
    db.from('areas_responsables').select('id,nombre').eq('activa', true).order('nombre')
  ]);
  for (const r of [prov, sedes, docs, estados, cats, areas]) if (r.error) throw r.error;
  cache = {
    t: Date.now(),
    data: { proveedor: prov.data, sedes: sedes.data, tiposDocumento: docs.data,
      estados: estados.data, categorias: cats.data, areas: areas.data }
  };
  return cache.data;
}

// ---------------------------------------------------------------------
// Utilidades
// ---------------------------------------------------------------------
const fmtLima = (iso, conHora = true) => new Intl.DateTimeFormat('es-PE', {
  timeZone: 'America/Lima', day: '2-digit', month: '2-digit', year: 'numeric',
  ...(conHora ? { hour: '2-digit', minute: '2-digit', hour12: false } : {})
}).format(new Date(iso));
const fmtFecha = d => d ? d.split('-').reverse().join('/') : '';
const s = v => (typeof v === 'string' ? v.trim() : '');

const correoActivo = () => !!(CFG.MAIL_WEBHOOK_URL || resend);

// Envío vía webhook de Make → Gmail de Google Workspace (preferido) o vía Resend
async function enviarPorWebhook(msg) {
  const adj = (msg.attachments || [])[0];
  const r = await fetch(CFG.MAIL_WEBHOOK_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      to: [].concat(msg.to), cc: msg.cc ? [].concat(msg.cc) : [], replyTo: msg.replyTo || '',
      subject: msg.subject, html: msg.html,
      filename: adj ? adj.filename : '', pdf: adj ? Buffer.from(adj.content).toString('base64') : ''
    }),
    signal: AbortSignal.timeout(60000)
  });
  const txt = await r.text();
  if (!r.ok) throw new Error(`Webhook ${r.status}: ${txt.slice(0, 200)}`);
  return txt.slice(0, 100);
}

async function enviarCorreo(reclamacionId, tipo, msg) {
  if (!correoActivo()) return false;
  let estado = 'enviado', msgId = null, error = null;
  try {
    if (CFG.MAIL_WEBHOOK_URL) {
      msgId = await enviarPorWebhook(msg);
    } else {
      const r = await resend.emails.send({ from: CFG.MAIL_FROM, ...msg });
      if (r.error) { estado = 'error'; error = r.error.message || JSON.stringify(r.error); }
      else msgId = r.data && r.data.id;
    }
  } catch (e) { estado = 'error'; error = e.message; }
  if (error) console.error(`Correo ${tipo}:`, error);
  await db.from('notificaciones').insert({
    reclamacion_id: reclamacionId, tipo, destinatario: [].concat(msg.to).join(', '),
    asunto: msg.subject, estado, proveedor_msg_id: msgId, error
  });
  return estado === 'enviado';
}

// Convierte una fila de v_reclamaciones al formato de la hoja
function filaAHoja(v, docs) {
  const nombreDoc = (docs.find(x => x.codigo === v.tipo_documento) || {}).nombre || v.tipo_documento;
  return {
    d: {
      sede: v.sede, nombres: v.nombres, apellidos: v.apellidos || '', tipoDoc: nombreDoc, numDoc: v.num_documento,
      domicilio: v.domicilio, departamento: v.departamento, provincia: v.provincia, distrito: v.distrito,
      telefono: v.telefono, email: v.email, esMenor: v.es_menor, apoderado: v.apoderado,
      apoderadoDoc: v.apoderado_num_documento, tipoBien: v.tipo_bien, monto: v.monto_reclamado,
      descripcionBien: v.descripcion_bien, tipo: v.tipo, detalle: v.detalle, pedido: v.pedido,
      medioRespuesta: v.medio_respuesta
    },
    r: {
      correlativo: v.correlativo, codigo: v.codigo, fecha: fmtLima(v.fecha_registro), limite: fmtFecha(v.fecha_limite),
      respuesta: v.fecha_respuesta ? { fecha: fmtLima(v.fecha_respuesta), observaciones: v.observaciones } : null
    }
  };
}

// ---------------------------------------------------------------------
// PÚBLICO: formulario
// ---------------------------------------------------------------------
app.use(express.static(path.join(__dirname, 'public'), { index: 'index.html' }));

app.get('/health', (req, res) => res.json({ ok: true, db: !!db, mail: correoActivo() }));

app.get('/config.js', async (req, res) => {
  res.type('application/javascript').set('Cache-Control', 'no-store');
  try {
    const c = await catalogos();
    res.send('window.CFG = ' + JSON.stringify({
      RAZON_SOCIAL: c.proveedor.razon_social, NOMBRE_COMERCIAL: c.proveedor.nombre_comercial,
      RUC: c.proveedor.ruc, DIRECCION: c.proveedor.direccion,
      SEDES: c.sedes.map(x => x.nombre), TIPOS_DOCUMENTO: c.tiposDocumento
    }) + ';');
  } catch (e) {
    console.error('config.js:', e.message);
    res.send('window.CFG = null;');
  }
});

// Anti-spam: 5 envíos por IP cada 10 minutos
const hits = new Map();
function limitar(req, res, next) {
  const ip = req.ip, now = Date.now(), win = 10 * 60 * 1000;
  const arr = (hits.get(ip) || []).filter(t => now - t < win);
  if (arr.length >= 5) return res.status(429).json({ error: 'Demasiados envíos. Intente en unos minutos.' });
  arr.push(now); hits.set(ip, arr);
  next();
}

app.post('/api/reclamo', limitar, async (req, res) => {
  const b = req.body || {};
  if (b.website) return res.status(400).json({ error: 'Solicitud no válida.' }); // honeypot
  if (!db) return res.status(503).json({ error: 'El servicio no está configurado. Intente más tarde.' });

  const d = {
    sede: s(b.sede), tipo_documento: s(b.tipoDoc), num_documento: s(b.numDoc).toUpperCase(),
    nombres: s(b.nombres), apellidos: s(b.apellidos), telefono: s(b.telefono), email: s(b.email).toLowerCase(),
    domicilio: s(b.domicilio), departamento: s(b.departamento), provincia: s(b.provincia), distrito: s(b.distrito),
    es_menor: b.esMenor === true, apoderado_nombre: s(b.apoderado), apoderado_num_documento: s(b.apoderadoDoc),
    descripcion_bien: s(b.descripcionBien), tipo: s(b.tipo), detalle: s(b.detalle), pedido: s(b.pedido),
    acepta_datos: b.aceptaDatos === true, ip: req.ip, user_agent: s(req.get('user-agent'))
  };
  const req_ = ['sede', 'tipo_documento', 'num_documento', 'nombres', 'apellidos', 'telefono', 'email', 'domicilio',
    'departamento', 'provincia', 'distrito', 'descripcion_bien', 'tipo', 'detalle', 'pedido'];
  if (req_.some(k => !d[k])) return res.status(400).json({ error: 'Complete todos los campos obligatorios.' });
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(d.email)) return res.status(400).json({ error: 'Correo electrónico no válido.' });
  if (!/^\d{6,12}$/.test(d.telefono)) return res.status(400).json({ error: 'Teléfono no válido.' });
  if (!['Reclamo', 'Queja'].includes(d.tipo)) return res.status(400).json({ error: 'Indique si es un reclamo o una queja.' });
  if (!d.acepta_datos) return res.status(400).json({ error: 'Debe autorizar el tratamiento de datos personales.' });
  const max = { detalle: 2500, pedido: 1500, descripcion_bien: 500, user_agent: 300 };
  for (const [k, v] of Object.entries(d)) {
    if (typeof v === 'string' && v.length > (max[k] || 200)) return res.status(400).json({ error: 'Texto demasiado largo.' });
  }

  try {
    const { data, error } = await db.rpc('registrar_reclamacion', { p: d });
    if (error) {
      if (error.code === '22023') return res.status(400).json({ error: error.message });
      throw error;
    }
    const reg = data[0];
    const c = await catalogos();
    const { data: v, error: e2 } = await db.from('v_reclamaciones').select('*').eq('id', reg.id).single();
    if (e2) throw e2;
    const { d: hd, r } = filaAHoja(v, c.tiposDocumento);
    const html = hojaHtml(hd, r, c.proveedor);

    let correoOk = false;
    if (correoActivo()) {
      const pdf = await hojaPdf(hd, r, c.proveedor);
      const adj = [{ filename: `Hoja de Reclamacion ${r.correlativo}.pdf`, content: pdf }];
      const a = await enviarCorreo(reg.id, 'aviso_colegio', {
        to: [c.proveedor.correo_reclamos || CFG.MAIL_TO], cc: CFG.MAIL_CC ? CFG.MAIL_CC.split(',') : undefined,
        replyTo: d.email,
        subject: `[Libro de Reclamaciones] ${d.tipo.toUpperCase()} N° ${r.correlativo} — ${v.sede} — ${v.reclamante}`,
        html: `<p><b>Nueva hoja registrada.</b> Fecha límite de respuesta: <b>${r.limite}</b> (15 días hábiles, improrrogable).</p>${html}`,
        attachments: adj
      });
      const bb = await enviarCorreo(reg.id, 'copia_reclamante', {
        to: [d.email], replyTo: c.proveedor.correo_reclamos || CFG.MAIL_TO,
        subject: `Copia de su hoja de reclamación N° ${r.correlativo} — ${c.proveedor.nombre_comercial}`,
        html: `<p>Estimado(a) ${esc(d.nombres)}:</p><p>Hemos recibido su ${d.tipo.toLowerCase()}. Adjuntamos copia de su hoja de reclamación. Le responderemos a este correo en un plazo no mayor a 15 días hábiles.</p>${html}`,
        attachments: adj
      });
      correoOk = a && bb;
    }
    res.json({ correlativo: r.correlativo, codigo: r.codigo, fecha: r.fecha, limite: r.limite, html, correoOk });
  } catch (e) {
    console.error('Error registrando:', e);
    res.status(500).json({ error: 'No se pudo registrar la hoja. Intente nuevamente.' });
  }
});

// ---------------------------------------------------------------------
// PRIVADO: dashboard (autenticación básica, usuarios en ADMIN_USERS)
// ---------------------------------------------------------------------
function igual(a, b) {
  const x = Buffer.from(String(a)), y = Buffer.from(String(b));
  return x.length === y.length && crypto.timingSafeEqual(x, y);
}
function auth(req, res, next) {
  const h = req.get('authorization') || '';
  if (h.startsWith('Basic ')) {
    const txt = Buffer.from(h.slice(6), 'base64').toString('utf8');
    const i = txt.indexOf(':');
    const u = txt.slice(0, i), p = txt.slice(i + 1);
    if (CFG.ADMIN_USERS.has(u) && igual(CFG.ADMIN_USERS.get(u), p)) { req.usuario = u; return next(); }
  }
  res.set('WWW-Authenticate', 'Basic realm="Libro de Reclamaciones - Panel", charset="UTF-8"');
  res.status(401).send('Acceso restringido');
}
const admin = express.Router();
admin.use(auth, (req, res, next) => {
  res.set('Cache-Control', 'no-store');
  if (!db) return res.status(503).json({ error: 'Base de datos no configurada' });
  next();
});

admin.get('/', (req, res) => res.sendFile(path.join(__dirname, 'views', 'admin.html')));

admin.get('/api/catalogos', async (req, res, next) => {
  try { res.json({ ...(await catalogos()), usuario: req.usuario }); } catch (e) { next(e); }
});

admin.get('/api/resumen', async (req, res, next) => {
  try {
    const [sedes, mensual, todas] = await Promise.all([
      db.from('v_resumen_sede').select('*'),
      db.from('v_resumen_mensual').select('*').order('mes'),
      db.from('v_reclamaciones').select('tipo,semaforo,categoria,fecha_respuesta,en_plazo,fecha')
    ]);
    for (const r of [sedes, mensual, todas]) if (r.error) throw r.error;
    const t = todas.data;
    const porCategoria = {};
    t.forEach(x => { const k = x.categoria || 'Sin clasificar'; porCategoria[k] = (porCategoria[k] || 0) + 1; });
    const respondidas = t.filter(x => x.fecha_respuesta);
    res.json({
      kpis: {
        total: t.length,
        abiertas: t.filter(x => !x.fecha_respuesta).length,
        vencidas: t.filter(x => x.semaforo === 'vencido').length,
        porVencer: t.filter(x => x.semaforo === 'por_vencer').length,
        respondidas: respondidas.length,
        pctEnPlazo: respondidas.length ? Math.round(100 * respondidas.filter(x => x.en_plazo).length / respondidas.length) : null,
        reclamos: t.filter(x => x.tipo === 'Reclamo').length,
        quejas: t.filter(x => x.tipo === 'Queja').length
      },
      porSede: sedes.data,
      porCategoria: Object.entries(porCategoria).map(([categoria, total]) => ({ categoria, total })).sort((a, b) => b.total - a.total),
      mensual: mensual.data
    });
  } catch (e) { next(e); }
});

const COLS_LISTA = 'id,correlativo,codigo,fecha_registro,fecha_limite,tipo,estado,estado_nombre,sede,sede_id,categoria,area,reclamante,num_documento,email,telefono,semaforo,dias_habiles_restantes,fecha_respuesta,hojas_del_reclamante';
function filtrar(q, f) {
  if (f.sede) q = q.eq('sede_id', f.sede);
  if (f.estado) q = q.eq('estado', f.estado);
  if (f.tipo) q = q.eq('tipo', f.tipo);
  if (f.semaforo) q = q.eq('semaforo', f.semaforo);
  if (f.categoria) q = q.eq('categoria_id', f.categoria);
  if (f.desde) q = q.gte('fecha', f.desde);
  if (f.hasta) q = q.lte('fecha', f.hasta);
  if (f.q) {
    const t = String(f.q).replace(/[%,()*]/g, ' ').trim();
    if (t) q = q.or(`reclamante.ilike.%${t}%,num_documento.ilike.%${t}%,correlativo.ilike.%${t}%,email.ilike.%${t}%`);
  }
  return q;
}

admin.get('/api/reclamaciones', async (req, res, next) => {
  try {
    const { data, error } = await filtrar(db.from('v_reclamaciones').select(COLS_LISTA), req.query)
      .order('fecha_registro', { ascending: false }).limit(500);
    if (error) throw error;
    res.json(data);
  } catch (e) { next(e); }
});

admin.get('/api/reclamaciones/:id', async (req, res, next) => {
  try {
    const id = req.params.id;
    const [v, h, n, c] = await Promise.all([
      db.from('v_reclamaciones').select('*').eq('id', id).single(),
      db.from('historial_estados').select('*').eq('reclamacion_id', id).order('created_at'),
      db.from('notificaciones').select('tipo,destinatario,asunto,estado,error,created_at').eq('reclamacion_id', id).order('created_at'),
      catalogos()
    ]);
    if (v.error) return res.status(404).json({ error: 'Hoja no encontrada' });
    if (h.error) throw h.error;
    if (n.error) throw n.error;
    const { d, r } = filaAHoja(v.data, c.tiposDocumento);
    let otras = [];
    if (v.data.hojas_del_reclamante > 1) {
      const o = await db.from('v_reclamaciones').select('id,correlativo,fecha,tipo,estado_nombre')
        .eq('num_documento', v.data.num_documento).eq('tipo_documento', v.data.tipo_documento).neq('id', id)
        .order('fecha_registro', { ascending: false });
      otras = o.data || [];
    }
    res.json({ hoja: v.data, html: hojaHtml(d, r, c.proveedor), historial: h.data, notificaciones: n.data, otras });
  } catch (e) { next(e); }
});

admin.patch('/api/reclamaciones/:id', async (req, res, next) => {
  try {
    const b = req.body || {};
    const { error } = await db.rpc('actualizar_gestion', {
      p_id: req.params.id, p_estado: b.estado || null,
      p_categoria: b.categoria ? Number(b.categoria) : null, p_area: b.area ? Number(b.area) : null,
      p_usuario: req.usuario, p_comentario: s(b.comentario) || null
    });
    if (error) throw error;
    res.json({ ok: true });
  } catch (e) { next(e); }
});

admin.post('/api/reclamaciones/:id/respuesta', async (req, res, next) => {
  try {
    const obs = s((req.body || {}).observaciones);
    const enviar = (req.body || {}).enviar !== false;
    if (obs.length < 10) return res.status(400).json({ error: 'Escriba la respuesta (mínimo 10 caracteres).' });
    if (obs.length > 5000) return res.status(400).json({ error: 'La respuesta es demasiado larga.' });
    const { error } = await db.rpc('registrar_respuesta', { p_id: req.params.id, p_observaciones: obs, p_usuario: req.usuario });
    if (error) throw error;

    let correoOk = null;
    if (enviar && correoActivo()) {
      const c = await catalogos();
      const { data: v } = await db.from('v_reclamaciones').select('*').eq('id', req.params.id).single();
      const { d, r } = filaAHoja(v, c.tiposDocumento);
      const html = hojaHtml(d, r, c.proveedor);
      const pdf = await hojaPdf(d, r, c.proveedor);
      correoOk = await enviarCorreo(v.id, 'respuesta', {
        to: [v.email], cc: [c.proveedor.correo_reclamos || CFG.MAIL_TO], replyTo: c.proveedor.correo_reclamos || CFG.MAIL_TO,
        subject: `Respuesta a su hoja de reclamación N° ${v.correlativo} — ${c.proveedor.nombre_comercial}`,
        html: `<p>Estimado(a) ${esc(v.nombres)}:</p><p>En atención a su ${v.tipo.toLowerCase()} N° ${v.correlativo}, le comunicamos lo siguiente:</p>
<blockquote style="border-left:3px solid #0b3d6e;margin:12px 0;padding:6px 12px;background:#f3f6fa">${esc(obs)}</blockquote>
<p>Atentamente,<br>${esc(c.proveedor.nombre_comercial)}</p><hr>${html}`,
        attachments: [{ filename: `Hoja de Reclamacion ${v.correlativo} (respuesta).pdf`, content: pdf }]
      });
    }
    res.json({ ok: true, correoOk });
  } catch (e) { next(e); }
});

admin.get('/api/export.csv', async (req, res, next) => {
  try {
    const { data, error } = await filtrar(db.from('v_reclamaciones').select('*'), req.query).order('fecha_registro');
    if (error) throw error;
    const cols = [['correlativo', 'N° correlativo'], ['codigo', 'Código'], ['fecha', 'Fecha'], ['sede', 'Sede'],
      ['tipo', 'Tipo'], ['estado_nombre', 'Estado'], ['categoria', 'Categoría'], ['area', 'Área'],
      ['reclamante', 'Reclamante'], ['tipo_documento', 'Tipo doc.'], ['num_documento', 'N° doc.'],
      ['telefono', 'Teléfono'], ['email', 'Correo'], ['apoderado', 'Apoderado'], ['descripcion_bien', 'Descripción'],
      ['detalle', 'Detalle'], ['pedido', 'Pedido'], ['fecha_limite', 'Fecha límite'], ['fecha_respuesta', 'Fecha respuesta'],
      ['en_plazo', 'En plazo'], ['observaciones', 'Respuesta'], ['respondido_por', 'Respondido por']];
    const q = v => '"' + String(v == null ? '' : v).replace(/"/g, '""') + '"';
    const csv = '﻿' + cols.map(c => q(c[1])).join(',') + '\n' +
      data.map(r => cols.map(([k]) => q(k === 'fecha_respuesta' && r[k] ? fmtLima(r[k]) : (k === 'en_plazo' && r[k] != null ? (r[k] ? 'Sí' : 'No') : r[k]))).join(',')).join('\n');
    res.set({ 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': 'attachment; filename="libro-reclamaciones.csv"' });
    res.send(csv);
  } catch (e) { next(e); }
});

app.use('/admin', admin);

app.use((err, req, res, next) => {
  console.error(err);
  res.status(500).json({ error: 'Error interno. Intente nuevamente.' });
});

const PORT = process.env.PORT || 3000;
app.listen(PORT, () => console.log('Libro de Reclamaciones en puerto ' + PORT));
