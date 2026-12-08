const PDFDocument = require('pdfkit');

const AVISOS = [
  'Reclamo: disconformidad relacionada a los productos o servicios. Queja: disconformidad no relacionada a los productos o servicios; o malestar o descontento respecto a la atención al público.',
  '* La formulación del reclamo no impide acudir a otras vías de solución de controversias ni es requisito previo para interponer una denuncia ante el INDECOPI.',
  '* El proveedor deberá dar respuesta al reclamo en un plazo no mayor a quince (15) días hábiles improrrogables.'
];

function esc(s) {
  return String(s == null ? '' : s)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/\n/g, '<br>');
}

/** Filas de la hoja: [seccion] o [etiqueta, valor] */
function filas(d, r) {
  const resp = r.respuesta || {};
  const monto = Number(d.monto) > 0 ? 'S/ ' + Number(d.monto).toFixed(2) : 'No aplica';
  const f = [
    ['N° correlativo', r.correlativo],
    ['Código de identificación', r.codigo],
    ['Fecha', r.fecha],
    ['Sede', d.sede],
    ['1. Identificación del consumidor reclamante'],
    ['Nombre', d.nombres + ' ' + d.apellidos],
    [d.tipoDoc, d.numDoc],
    ['Domicilio', `${d.domicilio} — ${d.distrito}, ${d.provincia}, ${d.departamento}`],
    ['Teléfono', d.telefono],
    ['Correo electrónico', d.email]
  ];
  if (d.esMenor) f.push(['Padre, madre o apoderado (menor de edad)', `${d.apoderado} — Doc. ${d.apoderadoDoc}`]);
  f.push(
    ['2. Identificación del bien contratado'],
    ['Tipo', d.tipoBien], ['Monto reclamado', monto], ['Descripción', d.descripcionBien],
    ['3. Detalle de la reclamación y pedido del consumidor'],
    ['Tipo', d.tipo], ['Detalle', d.detalle], ['Pedido', d.pedido], ['Respuesta por', d.medioRespuesta],
    ['4. Observaciones y acciones adoptadas por el proveedor'],
    ['Fecha de comunicación de la respuesta', resp.fecha || ''], ['Observaciones y acciones', resp.observaciones || '']
  );
  return f;
}

function hojaHtml(d, r, prov) {
  const rows = filas(d, r).map(x => x.length === 1
    ? `<tr><td colspan="2" style="padding:7px 8px;background:#0b3d6e;color:#fff;font-weight:bold">${esc(x[0])}</td></tr>`
    : `<tr><td style="padding:6px 8px;border:1px solid #ccd;background:#f3f6fa;width:38%;font-weight:bold">${esc(x[0])}</td><td style="padding:6px 8px;border:1px solid #ccd">${esc(x[1])}</td></tr>`
  ).join('');
  return `<div style="font-family:Arial,Helvetica,sans-serif;font-size:13px;color:#111;max-width:720px">
<h2 style="margin:0 0 4px;color:#0b3d6e;font-size:18px">LIBRO DE RECLAMACIONES — HOJA DE RECLAMACIÓN</h2>
<p style="margin:0 0 10px">${esc(prov.razon_social)} · RUC ${esc(prov.ruc)}<br>${esc(prov.direccion)}</p>
<table style="border-collapse:collapse;width:100%">${rows}</table>
<p style="font-size:11px;color:#444;margin-top:10px">${AVISOS.map(esc).join('<br>')}<br>Fecha límite de respuesta: <b>${esc(r.limite)}</b>.</p></div>`;
}

function hojaPdf(d, r, prov) {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: 'A4', margin: 40 });
    const chunks = [];
    doc.on('data', c => chunks.push(c));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);

    const W = doc.page.width - 80, X = 40, K = W * 0.36;
    doc.fillColor('#0b3d6e').font('Helvetica-Bold').fontSize(14).text('LIBRO DE RECLAMACIONES — HOJA DE RECLAMACIÓN');
    doc.moveDown(0.3).fillColor('#111').font('Helvetica').fontSize(9.5)
      .text(`${prov.razon_social} · RUC ${prov.ruc}`).text(prov.direccion).moveDown(0.6);

    for (const x of filas(d, r)) {
      if (x.length === 1) {
        const h = 18;
        if (doc.y + h > doc.page.height - 60) doc.addPage();
        const y = doc.y;
        doc.rect(X, y, W, h).fill('#0b3d6e');
        doc.fillColor('#fff').font('Helvetica-Bold').fontSize(9.5).text(x[0], X + 6, y + 5, { width: W - 12 });
        doc.y = y + h;
        continue;
      }
      const val = String(x[1] || ' ');
      doc.font('Helvetica').fontSize(9.5);
      const hv = doc.heightOfString(val, { width: W - K - 12 });
      doc.font('Helvetica-Bold');
      const hk = doc.heightOfString(x[0], { width: K - 12 });
      const h = Math.max(hv, hk, 10) + 10;
      if (doc.y + h > doc.page.height - 60) doc.addPage();
      const y = doc.y;
      doc.rect(X, y, K, h).fillAndStroke('#f3f6fa', '#ccccdd');
      doc.rect(X + K, y, W - K, h).stroke('#ccccdd');
      doc.fillColor('#111').font('Helvetica-Bold').text(x[0], X + 6, y + 5, { width: K - 12 });
      doc.font('Helvetica').text(val, X + K + 6, y + 5, { width: W - K - 12 });
      doc.y = y + h;
    }
    doc.moveDown(0.8).fillColor('#444').font('Helvetica').fontSize(8.5);
    AVISOS.forEach(a => doc.text(a, X, doc.y, { width: W }).moveDown(0.2));
    doc.font('Helvetica-Bold').text(`Fecha límite de respuesta: ${r.limite}`, X, doc.y, { width: W });
    doc.end();
  });
}

module.exports = { hojaHtml, hojaPdf, esc };
