// Reporte del comando scripts/recargar.ts: Markdown + CSV (Excel es-CO).
import * as fs from 'fs';
import * as path from 'path';
import type { ResultadoRecarga } from './recargaPse';
import { timestampArchivo, fechaLegible, formatoDuracion } from '../reportes/tipos';

function celda(v: unknown): string {
  return String(v ?? '').replace(/\|/g, '\\|').replace(/\r?\n/g, ' ');
}

function campoCsv(v: unknown): string {
  const s = String(v ?? '');
  return /[;"\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

const ENCABEZADOS = ['Usuario', 'Cuenta', 'Valor', 'Banco', 'Aprobación banco', 'Transacción PSE', 'CUS', 'TicketOfficeID', 'Estado Vía Rápida', 'Código autorización', 'Duración', 'Detalle'];

function fila(r: ResultadoRecarga): unknown[] {
  return [
    r.identifier, r.cuenta, r.valor, r.ok ? 'Aprobado' : 'Error', r.aprobacionBanco, r.transaccionPse, r.cus,
    r.ticketOfficeId, r.estadoViaRapida, r.codigoAutorizacion, formatoDuracion(r.duracionMs),
    r.mensaje + (r.captura ? ` (captura: ${r.captura})` : ''),
  ];
}

export function escribirReporteRecargas(resultados: ResultadoRecarga[], servidor: { id: string; nombre: string }, inicio: Date, raiz: string): string {
  const fin = new Date();
  const dir = path.join(raiz, `recargas_${servidor.id}_${timestampArchivo(inicio)}`);
  fs.mkdirSync(dir, { recursive: true });

  const ok = resultados.filter((r) => r.ok);
  const total = ok.reduce((s, r) => s + r.valor, 0);
  const md = [
    '# Recargas PSE (ambiente de pruebas)',
    '',
    `- Servidor: ${servidor.nombre}`,
    `- Inicio: ${fechaLegible(inicio)} · Duración: ${formatoDuracion(fin.getTime() - inicio.getTime())}`,
    `- Recargas: ${resultados.length} · Aprobadas por el banco: ${ok.length} · Con error: ${resultados.length - ok.length}`,
    `- Valor aprobado por el banco: $${total.toLocaleString('es-CO')}`,
    '',
    '> En pruebas la recarga queda "Pendiente" en Vía Rápida hasta que el job de conciliación la aprueba; el saldo se refleja después.',
    '',
    `| ${ENCABEZADOS.join(' | ')} |`,
    `|${ENCABEZADOS.map(() => '---').join('|')}|`,
    ...resultados.map((r) => `| ${fila(r).map(celda).join(' | ')} |`),
    '',
  ].join('\n');
  fs.writeFileSync(path.join(dir, 'resumen.md'), md, 'utf-8');

  const csv = '﻿' + [ENCABEZADOS, ...resultados.map(fila)].map((f) => f.map(campoCsv).join(';')).join('\r\n') + '\r\n';
  fs.writeFileSync(path.join(dir, 'recargas.csv'), csv, 'utf-8');
  return dir;
}

// Lee el usuarios.csv de una corrida del runner (separador ';', BOM, comillas)
// y devuelve los usuarios creados (estado exitoso o parcial) con su cuenta.
export function leerUsuariosCsv(archivo: string): { identifier: string; cuenta?: string }[] {
  const texto = fs.readFileSync(archivo, 'utf-8').replace(/^﻿/, '');
  const filas: string[][] = [];
  let campo = '', filaAct: string[] = [], comillas = false;
  for (let i = 0; i < texto.length; i++) {
    const c = texto[i];
    if (comillas) {
      if (c === '"' && texto[i + 1] === '"') { campo += '"'; i++; }
      else if (c === '"') comillas = false;
      else campo += c;
    } else if (c === '"') comillas = true;
    else if (c === ';') { filaAct.push(campo); campo = ''; }
    else if (c === '\n') { filaAct.push(campo.replace(/\r$/, '')); filas.push(filaAct); filaAct = []; campo = ''; }
    else campo += c;
  }
  if (campo || filaAct.length) { filaAct.push(campo); filas.push(filaAct); }

  const [enc, ...datos] = filas;
  const iDoc = enc.indexOf('Documento');
  const iEstado = enc.indexOf('Estado');
  const iCuenta = enc.indexOf('Cuenta');
  if (iDoc < 0 || iEstado < 0) throw new Error(`${archivo} no parece un usuarios.csv del runner (faltan columnas Documento/Estado)`);
  return datos
    .filter((f) => f.length > iDoc && ['exitoso', 'parcial'].includes(f[iEstado]))
    .map((f) => ({ identifier: f[iDoc], cuenta: iCuenta >= 0 && f[iCuenta] ? f[iCuenta] : undefined }));
}
