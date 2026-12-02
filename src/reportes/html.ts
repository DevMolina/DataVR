// Reporte HTML autocontenido (un solo archivo, sin dependencias externas):
// totales, filtros por estado, búsqueda y detalle por usuario con sus
// vehículos y el request/response de cada llamada.
import { FilaUsuario, MetaCorrida, calcularTotales, formatoDuracion, fechaLegible } from './tipos';

function esc(s: unknown): string {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));
}

// JSON seguro para incrustar dentro de <script>.
function jsonIncrustado(valor: unknown): string {
  const bs = String.fromCharCode(92);
  return JSON.stringify(valor)
    .split('<').join(bs + 'u003c')
    .split(String.fromCharCode(0x2028)).join(bs + 'u2028')
    .split(String.fromCharCode(0x2029)).join(bs + 'u2029');
}

export function generarHtml(filas: FilaUsuario[], meta: MetaCorrida): string {
  const t = calcularTotales(filas, meta);
  const conVehiculos = meta.modo !== 'sin-vehiculo';
  const pct = (n: number, d: number) => (d === 0 ? 0 : Math.round((n / d) * 100));

  const tarjetas = [
    { k: 'Usuarios', v: t.usuarios, cls: '', sub: `${filas.filter((f) => f.verificacionBD.includes('regenerado')).length} con datos regenerados` },
    { k: 'Exitosos', v: t.exitosos, cls: 'ok', sub: `${pct(t.exitosos, t.usuarios)}%` },
    { k: 'Parciales', v: t.parciales, cls: 'warn', sub: `${pct(t.parciales, t.usuarios)}%` },
    { k: 'Fallidos', v: t.fallidos, cls: 'err', sub: `${pct(t.fallidos, t.usuarios)}%` },
    ...(conVehiculos
      ? [{ k: 'Vehículos enrolados', v: `${t.vehiculosOk}/${t.vehiculosPedidos}`, cls: t.vehiculosFallidos ? 'warn' : 'ok', sub: `${t.vehiculosFallidos} con error` }]
      : []),
    ...(filas.some((f) => f.recarga)
      ? [(() => {
          const rs = filas.filter((f) => f.recarga).map((f) => f.recarga!);
          const ok = rs.filter((r) => r.ok);
          return { k: 'Recargas aprobadas', v: `${ok.length}/${rs.length}`, cls: ok.length === rs.length ? 'ok' : 'warn',
            sub: `$${ok.reduce((s, r) => s + r.valor, 0).toLocaleString('es-CO')} (banco)` };
        })()]
      : []),
    { k: 'Duración', v: formatoDuracion(t.duracionMs), cls: '' },
  ];

  const barra = t.usuarios
    ? `<div class="bar" role="img" aria-label="Distribución de resultados">
        <span class="ok" style="flex:${t.exitosos}"></span><span class="warn" style="flex:${t.parciales}"></span><span class="err" style="flex:${t.fallidos}"></span>
      </div>`
    : '';

  return `<!doctype html>
<html lang="es">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Creación masiva — ${esc(meta.servidor)} — ${esc(fechaLegible(meta.inicio))}</title>
<style>
  :root {
    --bg:#f7f7f5; --panel:#fff; --text:#1c1c1a; --muted:#6b6b66; --line:#e4e4df;
    --ok:#1f7a4d; --ok-bg:#e3f3ea; --warn:#9a6200; --warn-bg:#fbf0d9; --err:#b42318; --err-bg:#fde7e5;
    --accent:#2f5bd3; --mono: ui-monospace, SFMono-Regular, Consolas, monospace;
  }
  @media (prefers-color-scheme: dark) {
    :root { --bg:#141413; --panel:#1d1d1b; --text:#ececea; --muted:#9a9a94; --line:#2e2e2b;
      --ok:#5ccf93; --ok-bg:#163526; --warn:#f0b54a; --warn-bg:#3a2c10; --err:#f2877d; --err-bg:#3d1916; --accent:#8aa6ff; }
  }
  * { box-sizing:border-box; }
  body { margin:0; background:var(--bg); color:var(--text); font:14px/1.45 system-ui, -apple-system, "Segoe UI", Roboto, sans-serif; }
  main { max-width:1280px; margin:0 auto; padding:28px 24px 60px; }
  h1 { font-size:22px; margin:0 0 4px; }
  .meta { color:var(--muted); display:flex; flex-wrap:wrap; gap:6px 18px; margin-bottom:20px; }
  .meta b { color:var(--text); font-weight:600; }
  .cards { display:grid; grid-template-columns:repeat(auto-fit,minmax(150px,1fr)); gap:12px; margin-bottom:12px; }
  .card { background:var(--panel); border:1px solid var(--line); border-radius:10px; padding:12px 14px; }
  .card .k { color:var(--muted); font-size:12px; text-transform:uppercase; letter-spacing:.04em; }
  .card .v { font-size:24px; font-weight:650; font-variant-numeric:tabular-nums; }
  .card .s { color:var(--muted); font-size:12px; }
  .card.ok .v { color:var(--ok); } .card.warn .v { color:var(--warn); } .card.err .v { color:var(--err); }
  .bar { display:flex; height:8px; border-radius:4px; overflow:hidden; background:var(--line); margin-bottom:22px; }
  .bar .ok { background:var(--ok); } .bar .warn { background:var(--warn); } .bar .err { background:var(--err); }
  .tools { display:flex; flex-wrap:wrap; gap:8px; align-items:center; margin-bottom:12px; }
  .chip { border:1px solid var(--line); background:var(--panel); color:var(--text); border-radius:999px; padding:5px 12px; cursor:pointer; font:inherit; }
  .chip[aria-pressed="true"] { border-color:var(--accent); color:var(--accent); font-weight:600; }
  input[type=search] { flex:1; min-width:220px; padding:7px 12px; border-radius:8px; border:1px solid var(--line); background:var(--panel); color:var(--text); font:inherit; }
  .count { color:var(--muted); margin-left:auto; }
  table { width:100%; border-collapse:collapse; background:var(--panel); border:1px solid var(--line); border-radius:10px; overflow:hidden; }
  th, td { text-align:left; padding:8px 10px; border-bottom:1px solid var(--line); vertical-align:top; }
  th { font-size:12px; color:var(--muted); font-weight:600; background:var(--panel); position:sticky; top:0; }
  tr.u { cursor:pointer; } tr.u:hover td { background:color-mix(in srgb, var(--accent) 6%, transparent); }
  td.num, th.num { text-align:right; font-variant-numeric:tabular-nums; }
  .mono { font-family:var(--mono); font-size:12.5px; }
  .pill { display:inline-block; padding:1px 8px; border-radius:999px; font-size:12px; font-weight:600; white-space:nowrap; }
  .pill.exitoso, .pill.true { background:var(--ok-bg); color:var(--ok); }
  .pill.parcial { background:var(--warn-bg); color:var(--warn); }
  .pill.fallido, .pill.false { background:var(--err-bg); color:var(--err); }
  .msg { color:var(--muted); max-width:340px; }
  tr.det > td { background:var(--bg); padding:14px 18px; }
  tr.det[hidden] { display:none; }
  .det h4 { margin:4px 0 8px; font-size:13px; }
  .det table { font-size:13px; margin-bottom:12px; }
  details { margin:6px 0; } summary { cursor:pointer; color:var(--accent); }
  pre { background:var(--panel); border:1px solid var(--line); border-radius:8px; padding:10px; overflow:auto; max-height:320px; font-family:var(--mono); font-size:12px; margin:6px 0; }
  .empty { padding:30px; text-align:center; color:var(--muted); }
  .caret { display:inline-block; width:12px; color:var(--muted); transition:transform .15s; } tr.open .caret { transform:rotate(90deg); }
</style>
</head>
<body>
<main>
  <h1>Creación masiva de usuarios</h1>
  <div class="meta">
    <span>Servidor: <b>${esc(meta.servidor)}</b> <span class="mono">${esc(meta.baseURL)}</span></span>
    <span>Modo: <b class="mono">${esc(meta.modo)}</b></span>
    <span>Inicio: <b>${esc(fechaLegible(meta.inicio))}</b></span>
    <span>Fin: <b>${esc(fechaLegible(meta.fin))}</b></span>
  </div>
  <section class="cards">
    ${tarjetas.map((c) => `<div class="card ${c.cls}"><div class="k">${esc(c.k)}</div><div class="v">${esc(c.v)}</div>${'sub' in c && c.sub ? `<div class="s">${esc(c.sub)}</div>` : ''}</div>`).join('\n    ')}
  </section>
  ${barra}
  <div class="tools">
    <button class="chip" data-f="todos" aria-pressed="true">Todos</button>
    <button class="chip" data-f="exitoso" aria-pressed="false">Exitosos</button>
    <button class="chip" data-f="parcial" aria-pressed="false">Parciales</button>
    <button class="chip" data-f="fallido" aria-pressed="false">Fallidos</button>
    <input type="search" id="q" placeholder="Buscar documento, nombre, email, placa, EPC…">
    <span class="count" id="count"></span>
  </div>
  <table>
    <thead><tr>
      <th></th><th>#</th><th>Estado</th><th>Tipo</th><th>Documento</th><th>Nombre / Razón social</th><th>Email</th>
      <th class="num">HTTP</th><th>Cuenta</th>${conVehiculos ? '<th class="num">Vehículos</th>' : ''}<th class="num">Duración</th><th>Detalle</th>
    </tr></thead>
    <tbody id="rows"></tbody>
  </table>
</main>
<script id="data" type="application/json">${jsonIncrustado(filas)}</script>
<script>
(() => {
  const filas = JSON.parse(document.getElementById('data').textContent);
  const conVehiculos = ${conVehiculos ? 'true' : 'false'};
  const ETQ = { exitoso: 'Exitoso', parcial: 'Parcial', fallido: 'Fallido' };
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;' }[c]));
  const dur = (ms) => ms < 1000 ? ms + ' ms' : (ms < 60000 ? Math.round(ms / 1000) + ' s' : Math.floor(ms / 60000) + ' min ' + Math.round((ms % 60000) / 1000) + ' s');
  const pre = (titulo, v) => v == null || v === '' ? '' : '<details><summary>' + esc(titulo) + '</summary><pre>' + esc(typeof v === 'string' ? v : JSON.stringify(v, null, 2)) + '</pre></details>';
  const texto = (f) => [f.recarga ? f.recarga.cus + ' ' + f.recarga.aprobacionBanco : '', f.verificacionBD, f.documento, f.nombre, f.apellido, f.email, f.telefono, f.cuenta, f.mensaje, ...f.vehiculos.flatMap((v) => [v.placa, v.epc])].join(' ').toLowerCase();
  let filtro = 'todos', q = '';

  function detalle(f) {
    let h = '<h4>Datos del usuario</h4><div class="mono">' + esc(f.tipoDoc) + ' ' + esc(f.documento) + ' · ' + esc(f.email) + ' · Tel ' + esc(f.telefono) +
      (f.representante ? ' · Repr. ' + esc(f.representante) : '') + '</div>' +
      '<h4>Verificación en BD (CONTACTS)</h4><div>' + esc(f.verificacionBD) + '</div>';
    h += pre('Request alta (usersCl)', f.request) + pre('Response alta (HTTP ' + (f.httpCreacion || '—') + ')', f.response);
    if (f.recarga) {
      const r = f.recarga;
      h += '<h4>Recarga PSE</h4><table><thead><tr><th>Cuenta</th><th class="num">Valor</th><th>Banco</th><th>Aprobación</th><th>Transacción PSE</th><th>CUS</th><th>TicketOfficeID</th><th>Estado Vía Rápida</th><th class="num">Duración</th><th>Detalle</th></tr></thead><tbody><tr>' +
        '<td class="mono">' + esc(r.cuenta || '—') + '</td><td class="num">$' + Number(r.valor).toLocaleString('es-CO') + '</td><td><span class="pill ' + r.ok + '">' + (r.ok ? 'Aprobado' : 'Error') + '</span></td>' +
        '<td class="mono">' + esc(r.aprobacionBanco || '—') + '</td><td class="mono">' + esc(r.transaccionPse || '—') + '</td><td class="mono">' + esc(r.cus || '—') + '</td><td class="mono">' + esc(r.ticketOfficeId || '—') +
        '</td><td>' + esc(r.estadoViaRapida || '—') + '</td><td class="num">' + dur(r.duracionMs) + '</td><td class="msg">' + esc(r.mensaje) + '</td></tr></tbody></table>';
    }
    if (f.vehiculos.length) {
      h += '<h4>Vehículos</h4><table><thead><tr><th>#</th><th>Origen</th><th>Placa</th><th class="num">Cat.</th><th>EPC</th><th>Cuenta</th><th class="num">HTTP</th><th>Resultado</th><th>Mensaje</th><th>Verificación TAG</th><th class="num">Duración</th></tr></thead><tbody>';
      f.vehiculos.forEach((v, i) => {
        h += '<tr><td>' + (i + 1) + '</td><td>' + esc(v.origen) + '</td><td class="mono">' + esc(v.placa || '—') + '</td><td class="num">' + esc(v.categoria || '—') +
          '</td><td class="mono">' + esc(v.epc || '—') + '</td><td class="mono">' + esc(v.cuenta || '—') + '</td><td class="num">' + esc(v.http || '—') +
          '</td><td><span class="pill ' + v.ok + '">' + (v.ok ? 'OK' : 'Error') + '</span></td><td class="msg">' + esc(v.mensaje) + pre('Request', v.request) + pre('Response', v.response) +
          '</td><td class="msg">' + esc(v.verificacionBD) + '</td><td class="num">' + dur(v.duracionMs) + '</td></tr>';
      });
      h += '</tbody></table>';
    }
    return h;
  }

  function render() {
    const visibles = filas.filter((f) => (filtro === 'todos' || f.estado === filtro) && (!q || texto(f).includes(q)));
    const cols = conVehiculos ? 12 : 11;
    const tb = document.getElementById('rows');
    tb.innerHTML = visibles.length ? visibles.map((f) => {
      const i = filas.indexOf(f);
      const okV = f.vehiculos.filter((v) => v.ok).length;
      return '<tr class="u" data-i="' + i + '"><td><span class="caret">▶</span></td><td class="num">' + (i + 1) + '</td><td><span class="pill ' + f.estado + '">' + ETQ[f.estado] +
        '</span></td><td>' + esc(f.tipoDoc) + '</td><td class="mono">' + esc(f.documento) + '</td><td>' + esc((f.nombre + ' ' + f.apellido).trim()) + '</td><td>' + esc(f.email) +
        '</td><td class="num">' + esc(f.httpCreacion || '—') + '</td><td class="mono">' + esc(f.cuenta || '—') + '</td>' +
        (conVehiculos ? '<td class="num">' + okV + '/' + f.vehiculosPedidos + '</td>' : '') +
        '<td class="num">' + dur(f.duracionMs) + '</td><td class="msg">' + esc(f.mensaje) + '</td></tr>' +
        '<tr class="det" hidden><td colspan="' + cols + '">' + detalle(f) + '</td></tr>';
    }).join('') : '<tr><td colspan="' + cols + '" class="empty">Sin resultados para el filtro actual</td></tr>';
    document.getElementById('count').textContent = visibles.length + ' de ' + filas.length + ' usuarios';
  }

  document.getElementById('rows').addEventListener('click', (e) => {
    const tr = e.target.closest('tr.u');
    if (!tr) return;
    tr.classList.toggle('open');
    tr.nextElementSibling.hidden = !tr.classList.contains('open');
  });
  document.querySelectorAll('.chip').forEach((b) => b.addEventListener('click', () => {
    filtro = b.dataset.f;
    document.querySelectorAll('.chip').forEach((x) => x.setAttribute('aria-pressed', String(x === b)));
    render();
  }));
  document.getElementById('q').addEventListener('input', (e) => { q = e.target.value.trim().toLowerCase(); render(); });
  render();
})();
</script>
</body>
</html>
`;
}
