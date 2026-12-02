// Estructura de una fila del reporte de creación masiva. El runner
// (runner/crear-usuarios.spec.ts) la adjunta a cada test como 'ResumenFila'
// y reporters/resumen-reporter.ts la recolecta de todos los workers.
import type { ModoCreacion } from '../../config';
import type { ResultadoRecarga } from '../recargas/recargaPse';

export type EstadoUsuario = 'exitoso' | 'parcial' | 'fallido';

export interface VehiculoReporte {
  origen: 'alta' | 'enrolamiento';
  placa: string;
  categoria: number;
  epc: string;
  cuenta: string;
  http: number;
  ok: boolean;
  mensaje: string;
  // Resultado de la verificación en TAG de que la placa es nueva.
  verificacionBD: string;
  duracionMs: number;
  request?: unknown;
  response?: unknown;
}

export interface FilaUsuario {
  index: number;
  modo: ModoCreacion;
  tipoDoc: string;
  documento: string;
  nombre: string;
  apellido: string;
  representante: string;
  email: string;
  telefono: string;
  // Resultado de la verificación en CONTACTS de que el usuario es nuevo
  // (documento/email libres o regenerados).
  verificacionBD: string;
  httpCreacion: number;   // 0 si no se llegó a enviar la petición
  estado: EstadoUsuario;
  mensaje: string;        // detalle del resultado o del error
  cuenta: string;
  vehiculosPedidos: number;
  vehiculos: VehiculoReporte[];
  // Recarga de saldo por el front (solo si se corrió con RECARGAR).
  recarga?: ResultadoRecarga;
  duracionMs: number;
  request?: unknown;
  response?: unknown;
}

export interface MetaCorrida {
  servidorId: string;
  servidor: string;
  baseURL: string;
  modo: ModoCreacion;
  inicio: Date;
  fin: Date;
}

export const ETIQUETA_ESTADO: Record<EstadoUsuario, string> = {
  exitoso: '✅ Exitoso',
  parcial: '⚠️ Parcial',
  fallido: '❌ Fallido',
};

export interface Totales {
  usuarios: number;
  exitosos: number;
  parciales: number;
  fallidos: number;
  vehiculos: number;
  vehiculosOk: number;
  vehiculosFallidos: number;
  vehiculosPedidos: number;
  duracionMs: number;
}

export function calcularTotales(filas: FilaUsuario[], meta: MetaCorrida): Totales {
  const vehiculos = filas.flatMap((f) => f.vehiculos);
  return {
    usuarios: filas.length,
    exitosos: filas.filter((f) => f.estado === 'exitoso').length,
    parciales: filas.filter((f) => f.estado === 'parcial').length,
    fallidos: filas.filter((f) => f.estado === 'fallido').length,
    vehiculos: vehiculos.length,
    vehiculosOk: vehiculos.filter((v) => v.ok).length,
    vehiculosFallidos: vehiculos.filter((v) => !v.ok).length,
    vehiculosPedidos: filas.reduce((s, f) => s + f.vehiculosPedidos, 0),
    duracionMs: meta.fin.getTime() - meta.inicio.getTime(),
  };
}

export function formatoDuracion(ms: number): string {
  if (ms < 1000) return `${ms} ms`;
  const s = Math.round(ms / 1000);
  if (s < 60) return `${s} s`;
  return `${Math.floor(s / 60)} min ${s % 60} s`;
}

export function timestampArchivo(fecha: Date): string {
  const p = (n: number) => String(n).padStart(2, '0');
  return `${fecha.getFullYear()}-${p(fecha.getMonth() + 1)}-${p(fecha.getDate())}_${p(fecha.getHours())}-${p(fecha.getMinutes())}-${p(fecha.getSeconds())}`;
}

export function fechaLegible(fecha: Date): string {
  return fecha.toLocaleString('es-CO', { dateStyle: 'medium', timeStyle: 'medium' });
}
