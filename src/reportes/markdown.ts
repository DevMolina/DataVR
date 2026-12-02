import { FilaUsuario, MetaCorrida, ETIQUETA_ESTADO, calcularTotales, formatoDuracion, fechaLegible } from './tipos';

function celda(valor: unknown): string {
  return String(valor ?? '').replace(/\|/g, '\\|').replace(/\r?\n/g, ' ');
}

function tabla(encabezados: string[], filas: unknown[][]): string[] {
  return [
    `| ${encabezados.join(' | ')} |`,
    `|${encabezados.map(() => '---').join('|')}|`,
    ...filas.map((f) => `| ${f.map(celda).join(' | ')} |`),
  ];
}

export function generarMarkdown(filas: FilaUsuario[], meta: MetaCorrida): string {
  const t = calcularTotales(filas, meta);
  const conVehiculos = meta.modo !== 'sin-vehiculo';

  const lineas: string[] = [
    '# Resumen de creación masiva de usuarios',
    '',
    '| Dato | Valor |',
    '|---|---|',
    `| Servidor | ${celda(meta.servidor)} (${celda(meta.baseURL)}) |`,
    `| Modo | \`${meta.modo}\` |`,
    `| Inicio | ${fechaLegible(meta.inicio)} |`,
    `| Fin | ${fechaLegible(meta.fin)} |`,
    `| Duración | ${formatoDuracion(t.duracionMs)} |`,
    '',
    '## Totales',
    '',
    ...tabla(
      ['Usuarios', 'Exitosos', 'Parciales', 'Fallidos', ...(conVehiculos ? ['Vehículos OK', 'Vehículos fallidos'] : [])],
      [[t.usuarios, t.exitosos, t.parciales, t.fallidos, ...(conVehiculos ? [`${t.vehiculosOk}/${t.vehiculosPedidos}`, t.vehiculosFallidos] : [])]]
    ),
    '',
    '## Usuarios',
    '',
    ...tabla(
      ['#', 'Estado', 'Tipo', 'Documento', 'Nombre / Razón social', 'Email', 'Teléfono', 'HTTP alta', 'Cuenta', ...(conVehiculos ? ['Vehículos'] : []), 'Duración', 'Detalle'],
      filas.map((f, i) => [
        i + 1,
        ETIQUETA_ESTADO[f.estado],
        f.tipoDoc,
        f.documento,
        `${f.nombre} ${f.apellido}`.trim(),
        f.email,
        f.telefono,
        f.httpCreacion || '—',
        f.cuenta || '—',
        ...(conVehiculos ? [`${f.vehiculos.filter((v) => v.ok).length}/${f.vehiculosPedidos}`] : []),
        formatoDuracion(f.duracionMs),
        f.mensaje,
      ])
    ),
    '',
    '## Verificación en base de datos (usuario nuevo)',
    '',
    'Antes de cada alta se consultó `CONTACTS` (`USER_ID` y `EMAIL`) para garantizar que el usuario no estuviera registrado, y `TAG` (`VEHICLELICENCEPLATENUMBER`) para garantizar que cada placa fuera nueva; si el dato ya existía se regeneró. El detalle por placa está en la columna "Verificación TAG" de cada vehículo.',
    '',
    `- Usuarios con datos regenerados por duplicado: ${filas.filter((f) => f.verificacionBD.includes('regenerado')).length}`,
    `- Placas regeneradas por duplicado: ${filas.flatMap((f) => f.vehiculos).filter((v) => v.verificacionBD.includes('descartadas')).length}`,
    '',
    ...tabla(
      ['#', 'Tipo', 'Documento enviado', 'Email enviado', 'Verificación'],
      filas.map((f, i) => [i + 1, f.tipoDoc, f.documento, f.email, f.verificacionBD])
    ),
    '',
  ];

  if (conVehiculos) {
    lineas.push('## Vehículos por usuario', '');
    for (const f of filas.filter((x) => x.vehiculos.length > 0)) {
      lineas.push(`### ${f.tipoDoc} ${f.documento} — ${`${f.nombre} ${f.apellido}`.trim()}`, '');
      lineas.push(
        ...tabla(
          ['#', 'Origen', 'Placa', 'Categoría', 'EPC', 'Cuenta', 'HTTP', 'Resultado', 'Mensaje', 'Verificación TAG', 'Duración'],
          f.vehiculos.map((v, i) => [
            i + 1, v.origen, v.placa || '—', v.categoria || '—', v.epc || '—', v.cuenta || '—',
            v.http || '—', v.ok ? '✅ OK' : '❌ Error', v.mensaje, v.verificacionBD, formatoDuracion(v.duracionMs),
          ])
        ),
        ''
      );
    }
  }

  const conRecarga = filas.filter((f) => f.recarga);
  if (conRecarga.length > 0) {
    const ok = conRecarga.filter((f) => f.recarga!.ok);
    lineas.push(
      '## Recargas PSE',
      '',
      `- Recargas: ${conRecarga.length} · Aprobadas por el banco: ${ok.length} · Con error: ${conRecarga.length - ok.length}`,
      `- Valor aprobado por el banco: $${ok.reduce((s, f) => s + f.recarga!.valor, 0).toLocaleString('es-CO')}`,
      '',
      '> En pruebas la recarga queda "Pendiente" en Vía Rápida hasta que el job de conciliación la aprueba (unos minutos); el saldo se refleja después.',
      '',
      ...tabla(
        ['#', 'Documento', 'Cuenta', 'Valor', 'Banco', 'Aprobación', 'CUS', 'TicketOfficeID', 'Estado Vía Rápida', 'Duración', 'Detalle'],
        conRecarga.map((f, i) => {
          const r = f.recarga!;
          return [i + 1, f.documento, r.cuenta || '—', r.valor, r.ok ? '✅ Aprobado' : '❌ Error', r.aprobacionBanco || '—', r.cus || '—',
            r.ticketOfficeId || '—', r.estadoViaRapida || '—', formatoDuracion(r.duracionMs), r.mensaje];
        })
      ),
      ''
    );
  }

  const conError = filas.filter((f) => f.estado !== 'exitoso');
  if (conError.length > 0) {
    lineas.push('## Errores y advertencias', '');
    for (const f of conError) {
      lineas.push(`- **${f.tipoDoc} ${f.documento}** (${ETIQUETA_ESTADO[f.estado]}): ${celda(f.mensaje)}`);
      for (const v of f.vehiculos.filter((x) => !x.ok)) {
        lineas.push(`  - Vehículo ${v.placa || '(sin placa)'} / EPC ${v.epc || '—'}: ${celda(v.mensaje)}`);
      }
    }
    lineas.push('');
  }

  return lineas.join('\n');
}
