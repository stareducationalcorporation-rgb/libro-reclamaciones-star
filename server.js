const express = require('express');
const path = require('path');
const { createClient } = require('@supabase/supabase-js');
const { Resend } = require('resend');
const CFG = require('./lib/config');
const { hojaHtml, hojaPdf, esc } = require('./lib/hoja');

const app = express();
app.set('trust proxy', 1);
app.use(express.json({ limit: '50kb' }));
app.use(express.static(path.join(__dirname, 'public')));

const supabase = CFG.SUPABASE_SERVICE_ROLE_KEY
  ? createClient(CFG.SUPABASE_URL, CFG.SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false } })
  : null;
const resend = CFG.RESEND_API_KEY ? new Resend(CFG.RESEND_API_KEY) : null;

// ---------- Datos públicos del proveedor para el formulario ----------
app.get('/config.js', (req, res) => {
  const pub = {
    RAZON_SOCIAL: CFG.RAZON_SOCIAL, NOMBRE_COMERCIAL: CFG.NOMBRE_COMERCIAL,
    RUC: CFG.RUC, DIRECCION: CFG.DIRECCION, SEDES: CFG.SEDES
  };
  res.type('application/javascript').set('Cache-Control', 'no-store')
    .send('window.CFG = ' + JSON.stringify(pub) + ';');
});

app.get('/health', (req, res) => res.json({ ok: true, db: !!supabase, mail: !!resend }));

// ---------- Límite simple anti-spam: 5 envíos por IP cada 10 minutos ----------
const hits = new Map();
function limitar(req, res, next) {
  const ip = req.ip, now = Date.now(), win = 10 * 60 * 1000;
  const arr = (hits.get(ip) || []).filter(t => now - t < win);
  if (arr.length >= 5) return res.status(429).json({ error: 'Demasiados envíos. Intente en unos minutos.' });
  arr.push(now); hits.set(ip, arr);
  next();
}

// ---------- Utilidades de fecha (hora de Lima) ----------
function limaParts(date) {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Lima', year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', hour12: false
  }).formatToParts(date).map(x => [x.type, x.value]));
  return { y: +p.year, m: +p.month, d: +p.day, hh: p.hour === '24' ? '00' : p.hour, mi: p.minute };
}
function sumarDiasHabiles(y, m, d, dias) {
  const f = new Date(Date.UTC(y, m - 1, d));
  let c = 0;
  while (c < dias) {
    f.setUTCDate(f.getUTCDate() + 1);
    const iso = f.toISOString().slice(0, 10);
    const dow = f.getUTCDay();
    if (dow !== 0 && dow !== 6 && !CFG.FERIADOS.includes(iso)) c++;
  }
  return f.toISOString().slice(0, 10);
}
const ddmmyyyy = iso => iso.split('-').reverse().join('/');
const pad = (n, l) => String(n).padStart(l, '0');

// ---------- Validación ----------
const s = v => (typeof v === 'string' ? v.trim() : '');
function limpiar(b) {
  const d = {
    sede: s(b.sede), nombres: s(b.nombres), apellidos: s(b.apellidos), tipoDoc: s(b.tipoDoc),
    numDoc: s(b.numDoc), domicilio: s(b.domicilio), departamento: s(b.departamento),
    provincia: s(b.provincia), distrito: s(b.distrito), telefono: s(b.telefono), email: s(b.email).toLowerCase(),
    esMenor: b.esMenor === true, apoderado: s(b.apoderado), apoderadoDoc: s(b.apoderadoDoc),
    descripcionBien: s(b.descripcionBien), tipo: s(b.tipo), detalle: s(b.detalle), pedido: s(b.pedido),
    tipoBien: 'Servicio', monto: null, medioRespuesta: 'Correo electrónico'
  };
  const req = ['sede', 'nombres', 'apellidos', 'tipoDoc', 'numDoc', 'domicilio', 'departamento', 'provincia',
    'distrito', 'telefono', 'email', 'descripcionBien', 'tipo', 'detalle', 'pedido'];
  for (const k of req) if (!d[k]) throw new Error('Complete todos los campos obligatorios.');
  if (!CFG.SEDES.includes(d.sede)) throw new Error('Sede no válida.');
  if (!['DNI', 'Carné de extranjería', 'Pasaporte', 'RUC'].includes(d.tipoDoc)) throw new Error('Tipo de documento no válido.');
  if (d.tipoDoc === 'DNI' && !/^\d{8}$/.test(d.numDoc)) throw new Error('El DNI debe tener 8 dígitos.');
  if (d.tipoDoc === 'RUC' && !/^\d{11}$/.test(d.numDoc)) throw new Error('El RUC debe tener 11 dígitos.');
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(d.email)) throw new Error('Correo electrónico no válido.');
  if (!/^\d{6,12}$/.test(d.telefono)) throw new Error('Teléfono no válido.');
  if (d.esMenor && (!d.apoderado || !d.apoderadoDoc)) throw new Error('Complete los datos del padre, madre o apoderado.');
  if (!['Reclamo', 'Queja'].includes(d.tipo)) throw new Error('Indique si es un reclamo o una queja.');
  if (b.aceptaDatos !== true) throw new Error('Debe autorizar el tratamiento de datos personales.');
  const max = { detalle: 2500, pedido: 1500, descripcionBien: 500 };
  for (const [k, v] of Object.entries(d)) {
    if (typeof v === 'string' && v.length > (max[k] || 200)) throw new Error('Texto demasiado largo.');
  }
  return d;
}

// ---------- Registro ----------
app.post('/api/reclamo', limitar, async (req, res) => {
  if (req.body && req.body.website) return res.status(400).json({ error: 'Solicitud no válida.' }); // honeypot
  let d;
  try { d = limpiar(req.body || {}); } catch (e) { return res.status(400).json({ error: e.message }); }
  if (!supabase) return res.status(503).json({ error: 'El servicio no está configurado. Intente más tarde.' });

  try {
    const now = limaParts(new Date());
    const { data: numero, error: e1 } = await supabase.rpc('siguiente_correlativo', { p_anio: now.y });
    if (e1) throw e1;

    const correlativo = `${pad(numero, 6)}-${now.y}`;
    const codigo = `${CFG.PREFIJO_CODIGO}-${now.y}-${pad(numero, 6)}`;
    const limiteIso = sumarDiasHabiles(now.y, now.m, now.d, 15);
    const r = {
      correlativo, codigo,
      fecha: `${pad(now.d, 2)}/${pad(now.m, 2)}/${now.y} ${now.hh}:${now.mi}`,
      limite: ddmmyyyy(limiteIso)
    };

    const { data: fila, error: e2 } = await supabase.from('reclamaciones').insert({
      anio: now.y, numero, correlativo, codigo, fecha_limite: limiteIso,
      sede: d.sede, nombres: d.nombres, apellidos: d.apellidos, tipo_doc: d.tipoDoc, num_doc: d.numDoc,
      domicilio: d.domicilio, departamento: d.departamento, provincia: d.provincia, distrito: d.distrito,
      telefono: d.telefono, email: d.email, es_menor: d.esMenor,
      apoderado: d.esMenor ? d.apoderado : null, apoderado_doc: d.esMenor ? d.apoderadoDoc : null,
      tipo_bien: d.tipoBien, monto: null, descripcion_bien: d.descripcionBien,
      tipo: d.tipo, detalle: d.detalle, pedido: d.pedido, medio_respuesta: d.medioRespuesta
    }).select('id').single();
    if (e2) throw e2;

    const html = hojaHtml(d, r);
    let correoOk = false;
    if (resend) {
      try {
        const pdf = await hojaPdf(d, r);
        const adj = [{ filename: `Hoja de Reclamacion ${correlativo}.pdf`, content: pdf }];
        const a = await resend.emails.send({
          from: CFG.MAIL_FROM, to: [CFG.MAIL_TO], cc: CFG.MAIL_CC ? CFG.MAIL_CC.split(',') : undefined,
          replyTo: d.email,
          subject: `[Libro de Reclamaciones] ${d.tipo.toUpperCase()} N° ${correlativo} — ${d.nombres} ${d.apellidos}`,
          html: `<p><b>Nueva hoja registrada.</b> Fecha límite de respuesta: <b>${r.limite}</b> (15 días hábiles, improrrogable).</p>${html}`,
          attachments: adj
        });
        const b = await resend.emails.send({
          from: CFG.MAIL_FROM, to: [d.email], replyTo: CFG.MAIL_TO,
          subject: `Copia de su hoja de reclamación N° ${correlativo} — ${CFG.NOMBRE_COMERCIAL}`,
          html: `<p>Estimado(a) ${esc(d.nombres)}:</p><p>Hemos recibido su ${d.tipo.toLowerCase()}. Adjuntamos copia de su hoja de reclamación. Le responderemos a este correo en un plazo no mayor a 15 días hábiles.</p>${html}`,
          attachments: adj
        });
        if (a.error) console.error('Correo colegio:', a.error);
        if (b.error) console.error('Correo reclamante:', b.error);
        correoOk = !a.error && !b.error;
        if (correoOk) await supabase.from('reclamaciones').update({ correo_enviado: true }).eq('id', fila.id);
      } catch (e) {
        console.error('Error enviando correo:', e);
      }
    }

    res.json({ ...r, html, correoOk });
  } catch (e) {
    console.error('Error registrando:', e);
    res.status(500).json({ error: 'No se pudo registrar la hoja. Intente nuevamente.' });
  }
});

const PORT = process.env.PORT || 3000;
app.listen(PORT, () => console.log('Libro de Reclamaciones en puerto ' + PORT));
