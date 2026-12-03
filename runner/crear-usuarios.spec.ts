// Runner de creación masiva de usuarios (npm run masivo / npm run test:masivo).
// Comportamiento según CONFIG.MODO (ver config.ts):
//  - 'con-vehiculo' : POST usersCl con plate/category/epc en el body.
//  - 'sin-vehiculo' : POST usersCl omitiendo plate/category/epc.
//  - 'enrolamiento' : POST usersCl sin vehículo y luego, por cada usuario
//                     creado, login + POST vehiclesCl/add con N vehículos
//                     (N = VEHICULOS_POR_USUARIO).
// En todos los modos, antes del alta se verifica en CONTACTS que el
// documento y el email no estén registrados (si lo están, se regeneran):
// el runner siempre crea usuarios NUEVOS.
import { test, expect } from '@playwright/test';
import { faker } from '@faker-js/faker';
import { generarRegistros, sinVehiculo, RegistroUsuario } from '../src/generators/userGenerator';
import { cerrarPoolOracle } from '../src/db/oracle';
import { HTTP_EXITOSO, esResultadoAceptable } from '../src/testing/httpCodes';
import { validarFormatoRegistro, asegurarPlacaUnica, asegurarContactoUnico, describirVerificacion, AttachFn } from '../src/testing/registroHelpers';
import { leerEpcsCacheados } from '../src/testing/epcCache';
import { enrolarVehiculosUsuario, reservarPlacas, esperarCuenta, PlacaReservada } from '../src/enrolamiento/agregarVehiculo';
import { recargarPse } from '../src/recargas/recargaPse';
import { prepararBuzon } from '../src/correo/mailTm';
import { FilaUsuario, ETIQUETA_ESTADO } from '../src/reportes/tipos';
import { CONFIG } from '../config';

// Semilla fija: garantiza que faker genere los mismos datos en el proceso
// de colección de tests y en el worker de ejecución (evita "Test not found").
faker.seed(42);

const MODO = CONFIG.MODO;

// ---- EPCs: se toman de Oracle, cacheados por globalSetup.ts ----
const epcs: string[] = leerEpcsCacheados();

// ---- Plan de la corrida (en tiempo de carga del módulo, determinista) ----
interface PlanUsuario {
  registro: RegistroUsuario;
  vehiculos: number;        // vehículos a crear/enrolar para este usuario
  epcsEnrolamiento: string[]; // solo MODO 'enrolamiento'
}

const registros = generarRegistros(epcs);
let cursorEpc = 0;
const planes: PlanUsuario[] = registros.map((registro) => {
  if (MODO !== 'enrolamiento') {
    return { registro, vehiculos: MODO === 'con-vehiculo' ? 1 : 0, epcsEnrolamiento: [] };
  }
  const vehiculos = CONFIG.VEHICULOS_POR_USUARIO;
  // Cada vehículo enrolado necesita un EPC propio: no se reutilizan en ciclo.
  const asignados = epcs.slice(cursorEpc, cursorEpc + vehiculos);
  cursorEpc += vehiculos;
  return { registro, vehiculos, epcsEnrolamiento: asignados };
});

const totalVehiculos = planes.reduce((s, p) => s + p.vehiculos, 0);
console.log(`\n[INICIO] Modo: ${MODO}`);
console.log(`[INICIO] Usuarios a crear: ${planes.length}`);
if (MODO !== 'sin-vehiculo') console.log(`[INICIO] Vehículos: ${totalVehiculos}`);
console.log(`[INICIO] EPCs disponibles: ${epcs.length}`);
if (MODO === 'enrolamiento' && totalVehiculos > epcs.length) {
  console.warn(`[ADVERTENCIA] Se piden ${totalVehiculos} vehículos pero solo hay ${epcs.length} EPCs libres: los sobrantes fallarán.`);
}

// Placas ya usadas por este worker (evita repetir placa entre usuarios del mismo worker).
const placasUsadas = new Set<string>();

function mensajeDeRespuesta(body: unknown): string {
  if (body && typeof body === 'object') {
    const b = body as Record<string, unknown>;
    for (const k of ['message', 'mensaje', 'error', 'detail', 'description']) {
      if (typeof b[k] === 'string' && b[k]) return b[k] as string;
    }
  }
  return '';
}

// ---- Un test por usuario → aparece individualmente en el reporte HTML de Playwright ----
for (const [index, plan] of planes.entries()) {
  const { registro } = plan;
  const sufijo = MODO === 'enrolamiento' ? ` (+${plan.vehiculos} veh.)` : '';
  const label = `[${index + 1}/${planes.length}] ${registro.documentType} ${registro.identifier} — ${`${registro.firstName} ${registro.lastName}`.trim()}${sufijo}`;

  test(label, async ({ request, browser }, testInfo) => {
    // Cada vehículo enrolado agrega login/consultas: se amplía el timeout.
    test.setTimeout(30_000 + plan.vehiculos * 20_000 +
      (MODO === 'enrolamiento' ? CONFIG.ENROLAMIENTO_REINTENTOS_CUENTA * CONFIG.ENROLAMIENTO_ESPERA_CUENTA_MS : 0) +
      (CONFIG.RECARGAR ? 360_000 : 0)); // incluye la espera del correo de PSE (mail.tm)

    const attach: AttachFn = (name, opts) => testInfo.attach(name, opts);
    const inicio = Date.now();
    const fila: FilaUsuario = {
      index,
      modo: MODO,
      tipoDoc: registro.documentType,
      documento: registro.identifier,
      nombre: registro.firstName,
      apellido: registro.lastName,
      representante: registro.legalRepresentativeName ?? '',
      email: registro.email,
      telefono: registro.phone,
      verificacionBD: 'No verificado',
      httpCreacion: 0,
      estado: 'fallido',
      mensaje: '',
      cuenta: '',
      vehiculosPedidos: plan.vehiculos,
      vehiculos: [],
      duracionMs: 0,
    };
    let errorInesperado: unknown;

    try {
      validarFormatoRegistro(registro);
      // Verificación en BD: las placas deben ser nuevas (no existir en TAG) ANTES
      // de consumir el alta del usuario.
      let verificacionPlacaAlta = '';
      let placasReservadas: PlacaReservada[] = [];
      if (MODO === 'con-vehiculo') {
        verificacionPlacaAlta = await asegurarPlacaUnica(registro, attach, placasUsadas);
      } else if (MODO === 'enrolamiento') {
        placasReservadas = await reservarPlacas(plan.vehiculos, placasUsadas);
      }
      // Verificación en BD: el usuario debe ser nuevo (documento y email libres en CONTACTS).
      fila.verificacionBD = 'Error al consultar CONTACTS';
      const verificacion = await asegurarContactoUnico(registro, attach);
      fila.verificacionBD = describirVerificacion(verificacion, registro);

      // Buzón mail.tm del usuario (para leer el código de PSE en la recarga).
      // Si mail.tm falla el alta sigue: solo la recarga de un pagador nuevo lo necesita.
      if (CONFIG.CORREO.proveedor === 'mailtm') try {
        const direccion = await prepararBuzon(registro.email);
        if (direccion !== registro.email) {
          console.warn(`↻ Dominio de mail.tm cambió: ${registro.email} → ${direccion} (actualiza CONFIG.CORREO.dominio)`);
          registro.email = direccion;
          registro.validEmail = direccion;
        }
      } catch (e) {
        console.warn(`⚠ No se creó el buzón ${registro.email} en mail.tm: ${(e as Error).message}`);
      }
      fila.documento = registro.identifier;
      fila.email = registro.email;

      // Ubicación vacía en el runner (se sobreescribe aquí y no en el generador
      // porque tests/ usa el mismo generador como base válida para sus mutaciones).
      const base = { ...registro, address: '', country: '', department: '', locationId: '' };
      const payload = MODO === 'con-vehiculo' ? base : sinVehiculo(base);

      const inicioAlta = Date.now();
      const response = await request.post('/settings-users/api/v1/usersCl', { data: payload });
      const duracionAlta = Date.now() - inicioAlta;
      const responseBody = await response.json().catch(() => ({}));
      const status = response.status();

      fila.httpCreacion = status;
      fila.request = payload;
      fila.response = responseBody;
      await attach('Request', { contentType: 'application/json', body: Buffer.from(JSON.stringify(payload, null, 2)) });
      await attach(`Response HTTP ${status}`, { contentType: 'application/json', body: Buffer.from(JSON.stringify(responseBody, null, 2)) });

      if (!esResultadoAceptable(status)) {
        fila.estado = 'fallido';
        fila.mensaje = `Alta rechazada (HTTP ${status})${mensajeDeRespuesta(responseBody) ? `: ${mensajeDeRespuesta(responseBody)}` : ''}`;
      } else if (MODO === 'con-vehiculo') {
        const ok = status === HTTP_EXITOSO;
        fila.vehiculos.push({
          origen: 'alta',
          placa: registro.plate,
          categoria: registro.category,
          epc: registro.epc,
          cuenta: '',
          http: status,
          ok,
          mensaje: ok ? 'Enrolado en el alta' : 'Usuario creado, enrolamiento fallido (HTTP 204)',
          verificacionBD: verificacionPlacaAlta,
          duracionMs: duracionAlta,
        });
        fila.estado = ok ? 'exitoso' : 'parcial';
        fila.mensaje = ok ? 'Usuario y vehículo creados' : 'Usuario creado, enrolamiento fallido';
      } else if (MODO === 'sin-vehiculo') {
        fila.estado = 'exitoso';
        fila.mensaje = `Usuario creado sin vehículo (HTTP ${status})`;
      } else {
        // MODO 'enrolamiento': enrolar vehículos al usuario recién creado.
        const res = await enrolarVehiculosUsuario(request, {
          identifier: registro.identifier,
          cantidad: plan.vehiculos,
          epcs: plan.epcsEnrolamiento,
          placasUsadas,
          placasReservadas,
          reintentosCuenta: CONFIG.ENROLAMIENTO_REINTENTOS_CUENTA,
          esperaCuentaMs: CONFIG.ENROLAMIENTO_ESPERA_CUENTA_MS,
        });
        fila.cuenta = res.account;
        fila.vehiculos = res.intentos.map((i) => ({
          origen: 'enrolamiento' as const,
          placa: i.plate,
          categoria: i.category,
          epc: i.epc,
          cuenta: i.account,
          http: i.http,
          ok: i.ok,
          mensaje: i.mensaje,
          verificacionBD: i.verificacionPlaca,
          duracionMs: i.duracionMs,
          request: i.requestBody ?? undefined,
          response: i.responseBody ?? undefined,
        }));
        await attach('Enrolamiento', { contentType: 'application/json', body: Buffer.from(JSON.stringify(res, null, 2)) });

        const okCount = fila.vehiculos.filter((v) => v.ok).length;
        fila.estado = okCount === plan.vehiculos ? 'exitoso' : 'parcial';
        fila.mensaje = res.error
          ? `Usuario creado; enrolamiento no realizado: ${res.error}`
          : `Usuario creado; ${okCount}/${plan.vehiculos} vehículos enrolados`;
      }

      // Recarga de saldo por el front (opcional): solo si el usuario se creó.
      if (CONFIG.RECARGAR && fila.estado !== 'fallido') {
        if (!fila.cuenta) {
          fila.cuenta = (await esperarCuenta(
            registro.identifier, CONFIG.ENROLAMIENTO_REINTENTOS_CUENTA, CONFIG.ENROLAMIENTO_ESPERA_CUENTA_MS
          )) ?? '';
        }
        const recarga = await recargarPse(browser, {
          identifier: registro.identifier,
          password: CONFIG.PASSWORD,
          valor: CONFIG.RECARGA_VALOR,
          cuenta: fila.cuenta || undefined,
        }, testInfo.outputPath('capturas'));
        fila.recarga = recarga;
        fila.cuenta ||= recarga.cuenta;
        if (recarga.captura) await testInfo.attach('Recarga - error', { path: recarga.captura, contentType: 'image/png' });
        if (recarga.ok) {
          fila.mensaje += `; recarga $${recarga.valor.toLocaleString('es-CO')} aprobada por el banco (${recarga.estadoViaRapida || 'sin estado'} en Vía Rápida)`;
        } else {
          fila.estado = 'parcial';
          fila.mensaje += `; recarga fallida: ${recarga.mensaje}`;
        }
      }
    } catch (e) {
      errorInesperado = e;
      fila.estado = 'fallido';
      fila.mensaje = `Error: ${(e as Error).message}`;
    } finally {
      fila.duracionMs = Date.now() - inicio;
      // Fila para los reportes finales (reporters/resumen-reporter.ts). Se
      // adjunta siempre, incluso si hubo error, para que no desaparezca del reporte.
      await attach('ResumenFila', { contentType: 'application/json', body: Buffer.from(JSON.stringify(fila)) });
      testInfo.annotations.push({ type: ETIQUETA_ESTADO[fila.estado], description: fila.mensaje });

      const icono = fila.estado === 'exitoso' ? '✓' : fila.estado === 'parcial' ? '⚠' : '✗';
      const log = fila.estado === 'fallido' ? console.error : fila.estado === 'parcial' ? console.warn : console.log;
      log(`${icono} ${fila.tipoDoc} ${fila.documento} | ${fila.email} | ${fila.mensaje}`);
    }

    if (errorInesperado) throw errorInesperado;
    // Solo falla el test si el usuario no se creó; los enrolamientos fallidos
    // quedan como "Parcial" (igual que el HTTP 204).
    expect(fila.estado, fila.mensaje).not.toBe('fallido');
  });
}

// ---- Cierre del pool de conexiones Oracle ----
test.afterAll(async () => {
  await cerrarPoolOracle();
});
