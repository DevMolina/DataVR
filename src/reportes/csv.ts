// CSV pensados para abrirse directo en Excel con configuración regional
// es-CO: separador ';' y BOM UTF-8 para que tildes y ñ se vean bien.
import { FilaUsuario } from './tipos';

const SEP = ';';
const BOM = '﻿';

function campo(valor: unknown): string {
  const s = String(valor ?? '');
  return /[;"\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

function csv(encabezados: string[], filas: unknown[][]): string {
  return BOM + [encabezados, ...filas].map((f) => f.map(campo).join(SEP)).join('\r\n') + '\r\n';
}

export function generarCsvUsuarios(filas: FilaUsuario[]): string {
  return csv(
    ['#', 'Estado', 'Tipo documento', 'Documento', 'Nombre / Razón social', 'Apellido', 'Representante legal',
      'Email', 'Teléfono', 'Verificación BD', 'HTTP alta', 'Cuenta', 'Vehículos pedidos', 'Vehículos OK', 'Recarga valor', 'Recarga banco', 'Recarga aprobación', 'Recarga CUS', 'Recarga estado VR', 'Duración (ms)', 'Modo', 'Detalle'],
    filas.map((f, i) => [
      i + 1, f.estado, f.tipoDoc, f.documento, f.nombre, f.apellido, f.representante,
      f.email, f.telefono, f.verificacionBD, f.httpCreacion, f.cuenta, f.vehiculosPedidos,
      f.vehiculos.filter((v) => v.ok).length,
      f.recarga?.valor ?? '', f.recarga ? (f.recarga.ok ? 'Aprobado' : 'Error') : '', f.recarga?.aprobacionBanco ?? '',
      f.recarga?.cus ?? '', f.recarga?.estadoViaRapida ?? '',
      f.duracionMs, f.modo, f.mensaje,
    ])
  );
}

export function generarCsvVehiculos(filas: FilaUsuario[]): string {
  return csv(
    ['Documento usuario', 'Tipo documento', 'Origen', 'Placa', 'Categoría', 'EPC', 'Cuenta', 'HTTP', 'OK', 'Duración (ms)', 'Mensaje', 'Verificación TAG'],
    filas.flatMap((f) =>
      f.vehiculos.map((v) => [
        f.documento, f.tipoDoc, v.origen, v.placa, v.categoria, v.epc, v.cuenta, v.http, v.ok ? 'SI' : 'NO', v.duracionMs, v.mensaje, v.verificacionBD,
      ])
    )
  );
}
