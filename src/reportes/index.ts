import * as fs from 'fs';
import * as path from 'path';
import { FilaUsuario, MetaCorrida, timestampArchivo } from './tipos';
import { generarMarkdown } from './markdown';
import { generarCsvUsuarios, generarCsvVehiculos } from './csv';
import { generarHtml } from './html';

export * from './tipos';

// Escribe todos los formatos de la corrida en reports/registros_<servidor>_<fecha>_<hora>/
// y devuelve la carpeta. Cada corrida tiene su propia carpeta (no se sobrescribe).
export function escribirReportesCorrida(filas: FilaUsuario[], meta: MetaCorrida, raiz: string): string {
  const dir = path.join(raiz, `registros_${meta.servidorId}_${timestampArchivo(meta.inicio)}`);
  fs.mkdirSync(dir, { recursive: true });

  fs.writeFileSync(path.join(dir, 'reporte.html'), generarHtml(filas, meta), 'utf-8');
  fs.writeFileSync(path.join(dir, 'resumen.md'), generarMarkdown(filas, meta), 'utf-8');
  fs.writeFileSync(path.join(dir, 'usuarios.csv'), generarCsvUsuarios(filas), 'utf-8');
  if (meta.modo !== 'sin-vehiculo') {
    fs.writeFileSync(path.join(dir, 'vehiculos.csv'), generarCsvVehiculos(filas), 'utf-8');
  }
  return dir;
}
