// Recarga saldo por el front (PSE / banco de pruebas) a uno o varios usuarios
// YA CREADOS. Ver src/recargas/recargaPse.ts.
//
// Uso:
//   npm run recargar -- --user 1049625159 [--cuenta 24829] [--valor 30000]
//   npm run recargar -- --desde reports/registros_vr3_<fecha>/usuarios.csv [--valor 50000] [--paralelo 2]
//   Opciones: --servidor vr3, --password <clave> (por defecto CONFIG.PASSWORD), --headed
//   (--headed además permite escribir a mano el código que PSE envía al correo de un pagador nuevo)
//
// No requiere Oracle: la cuenta se elige en el combo del front (la indicada o la primera).
import * as path from 'path';
import { chromium } from '@playwright/test';

function parseArgs(argv: string[]): Record<string, string> {
  const args: Record<string, string> = {};
  for (let i = 0; i < argv.length; i++) {
    if (!argv[i].startsWith('--')) continue;
    const [k, inline] = argv[i].slice(2).split('=');
    const sig = argv[i + 1];
    if (inline !== undefined) args[k] = inline;
    else if (sig === undefined || sig.startsWith('--')) args[k] = 'true';
    else { args[k] = sig; i++; }
  }
  return args;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  // SERVIDOR debe fijarse antes de cargar config/servidores.
  if (args.servidor) process.env.SERVIDOR = args.servidor;
  if (args.correo) process.env.CORREO_PROVEEDOR = args.correo;
  const { CONFIG } = await import('../config');
  const { servidorActivo } = await import('../src/config/servidores');
  const { recargarPse } = await import('../src/recargas/recargaPse');
  const { escribirReporteRecargas, leerUsuariosCsv } = await import('../src/recargas/reporte');

  const valor = args.valor ? Number(args.valor) : CONFIG.RECARGA_VALOR;
  if (!Number.isInteger(valor) || valor <= 0) throw new Error(`--valor inválido: ${args.valor}`);
  const password = args.password ?? CONFIG.PASSWORD;
  const paralelo = Math.max(1, Number(args.paralelo ?? 1));

  let objetivos: { identifier: string; cuenta?: string }[];
  if (args.desde) objetivos = leerUsuariosCsv(path.resolve(args.desde));
  else if (args.user) objetivos = [{ identifier: args.user, cuenta: args.cuenta }];
  else {
    console.error('Uso: npm run recargar -- --user <ID> [--cuenta N] [--valor N] | --desde <usuarios.csv> [--paralelo N]');
    process.exit(1);
  }
  if (objetivos.length === 0) {
    console.error('No hay usuarios para recargar.');
    process.exit(1);
  }

  const srv = servidorActivo();
  const inicio = new Date();
  const raizReportes = path.resolve(__dirname, '..', 'reports');
  console.log(`[RECARGAS] ${objetivos.length} recarga(s) de $${valor.toLocaleString('es-CO')} contra ${srv.nombre} (paralelo ${paralelo})`);

  const headed = args.headed === 'true' || CONFIG.RECARGA_HEADED;
  const browser = await chromium.launch({ channel: 'msedge', headless: !headed });
  const resultados: Awaited<ReturnType<typeof recargarPse>>[] = [];
  try {
    const cola = [...objetivos];
    await Promise.all(Array.from({ length: paralelo }, async () => {
      for (let o = cola.shift(); o; o = cola.shift()) {
        const r = await recargarPse(browser, { identifier: o.identifier, password, valor, cuenta: o.cuenta, otpManual: headed }, path.join(raizReportes, 'capturas'));
        resultados.push(r);
        console.log(`${r.ok ? '✓' : '✗'} ${r.identifier} | cuenta ${r.cuenta || '—'} | ${r.mensaje}`);
      }
    }));
  } finally {
    await browser.close();
  }

  const dir = escribirReporteRecargas(resultados, srv, inicio, raizReportes);
  const ok = resultados.filter((r) => r.ok).length;
  console.log(`\nAprobadas por el banco: ${ok}/${resultados.length}. Reporte: ${dir}`);
  if (ok < resultados.length) process.exit(1);
}

main().catch((e) => {
  console.error('Error fatal:', e.message);
  process.exit(1);
});
