// Orquesta el flujo de "agregar vehículos a un usuario ya creado": resuelve
// la cuenta del usuario (TB_ACCOUNT), hace login como ese usuario, genera
// placa(s) únicas (CONFIG.FORMATOS_PLACA / RANGO_LETRA_INICIAL_PLACA) y
// llama a vehicles-manager por cada vehículo.
//
// Lo usan:
//  - runner/crear-usuarios.spec.ts en MODO 'enrolamiento' (justo después de
//    crear el usuario, con EPCs pre-asignados por el runner).
//  - scripts/agregar-vehiculo.ts (CLI para un usuario existente).
import { request, type APIRequestContext } from '@playwright/test';
import { faker } from '@faker-js/faker';
import { generarPlaca } from '../generators/userGenerator';
import { obtenerEpcsDisponibles, obtenerCuentaPorIdentificador } from '../db/oracle';
import { obtenerPlacaNueva, describirVerificacionPlaca, PlacaDescartada } from '../testing/registroHelpers';
import { loginUsuario, enrolarVehiculo, DatosEnrolamiento } from './apiClient';
import { usoCompartido } from '../../playwright.use.shared';
import { CONFIG } from '../../config';

export interface ResultadoIntentoEnrolamiento {
  intento: number;
  plate: string;
  epc: string;
  category: number;
  account: string;
  http: number;
  ok: boolean;
  mensaje: string;
  verificacionPlaca: string; // resultado de la verificación en TAG antes de enviar
  duracionMs: number;
  requestBody: unknown;
  responseBody: unknown;
}

export interface ResultadoAgregarVehiculos {
  identifier: string;
  account: string;
  // Error que impidió enrolar (cuenta no encontrada, login fallido...). Si
  // existe, `intentos` contiene un intento fallido por cada vehículo pedido.
  error?: string;
  intentos: ResultadoIntentoEnrolamiento[];
}

export interface OpcionesEnrolamiento {
  identifier: string;
  cantidad: number;
  // EPCs a usar, en orden. Debe haber al menos `cantidad`.
  epcs: string[];
  // Placas ya tomadas en esta corrida (se comparte entre usuarios del mismo worker).
  placasUsadas?: Set<string>;
  // Placas reservadas y verificadas en TAG ANTES del alta del usuario
  // (ver reservarPlacas). Si faltan, se generan aquí.
  placasReservadas?: PlacaReservada[];
  // Reintentos para encontrar la cuenta: recién creado el usuario, TB_ACCOUNT
  // puede tardar en reflejarla.
  reintentosCuenta?: number;
  esperaCuentaMs?: number;
}

const esperar = (ms: number) => new Promise((r) => setTimeout(r, ms));

function mensajeDeRespuesta(body: unknown): string {
  if (body && typeof body === 'object') {
    const b = body as Record<string, unknown>;
    for (const k of ['message', 'mensaje', 'error', 'detail', 'description']) {
      if (typeof b[k] === 'string' && b[k]) return b[k] as string;
    }
  }
  return typeof body === 'string' ? body : '';
}

export interface PlacaReservada {
  placa: string;
  descartadas: PlacaDescartada[];
}

// Genera y verifica en TAG `cantidad` placas nuevas. El runner lo llama
// ANTES de crear el usuario, para no consumir un alta si no hay placas libres.
export async function reservarPlacas(cantidad: number, placasUsadas: Set<string>): Promise<PlacaReservada[]> {
  const reservadas: PlacaReservada[] = [];
  for (let i = 0; i < cantidad; i++) {
    const inicial = generarPlaca(CONFIG.RANGO_LETRA_INICIAL_PLACA, CONFIG.FORMATOS_PLACA);
    reservadas.push(await obtenerPlacaNueva(inicial, placasUsadas));
  }
  return reservadas;
}

// Confirma en TAG, justo antes de enrolar, que la placa sigue libre (pudo
// tomarse entre la reserva y el enrolamiento). Si no hay reserva, genera una.
async function confirmarPlaca(reservada: PlacaReservada | undefined, placasUsadas: Set<string>): Promise<PlacaReservada> {
  if (!reservada) {
    const inicial = generarPlaca(CONFIG.RANGO_LETRA_INICIAL_PLACA, CONFIG.FORMATOS_PLACA);
    return obtenerPlacaNueva(inicial, placasUsadas);
  }
  placasUsadas.delete(reservada.placa); // es nuestra: no contarla como "repetida en la corrida"
  const r = await obtenerPlacaNueva(reservada.placa, placasUsadas);
  return { placa: r.placa, descartadas: [...reservada.descartadas, ...r.descartadas] };
}

export async function esperarCuenta(identifier: string, reintentos: number, esperaMs: number): Promise<string | null> {
  for (let i = 0; i <= reintentos; i++) {
    const cuenta = await obtenerCuentaPorIdentificador(identifier);
    if (cuenta) return String(cuenta);
    if (i < reintentos) await esperar(esperaMs);
  }
  return null;
}

// Enrola `cantidad` vehículos al usuario usando un APIRequestContext ya
// creado. No lanza por errores de negocio (cuenta inexistente, login o
// enrolamiento fallidos): los devuelve en el resultado para que el llamador
// los reporte.
export async function enrolarVehiculosUsuario(
  ctx: APIRequestContext,
  opciones: OpcionesEnrolamiento
): Promise<ResultadoAgregarVehiculos> {
  const {
    identifier,
    cantidad,
    epcs,
    placasUsadas = new Set<string>(),
    placasReservadas = [],
    reintentosCuenta = 0,
    esperaCuentaMs = 0,
  } = opciones;

  const fallarTodos = (account: string, error: string): ResultadoAgregarVehiculos => ({
    identifier,
    account,
    error,
    intentos: Array.from({ length: cantidad }, (_, i) => ({
      intento: i + 1,
      plate: placasReservadas[i]?.placa ?? '',
      epc: epcs[i] ?? '',
      category: 0,
      account,
      http: 0,
      ok: false,
      mensaje: error,
      verificacionPlaca: placasReservadas[i]
        ? describirVerificacionPlaca(placasReservadas[i].placa, placasReservadas[i].descartadas)
        : 'No verificada',
      duracionMs: 0,
      requestBody: null,
      responseBody: null,
    })),
  });

  const account = await esperarCuenta(identifier, reintentosCuenta, esperaCuentaMs);
  if (!account) {
    return fallarTodos('', `No se encontró cuenta en TB_ACCOUNT para "${identifier}"`);
  }

  let token: string;
  try {
    token = await loginUsuario(ctx, identifier, CONFIG.PASSWORD);
  } catch (e) {
    return fallarTodos(account, (e as Error).message);
  }

  const intentos: ResultadoIntentoEnrolamiento[] = [];
  for (let i = 0; i < cantidad; i++) {
    const epc = epcs[i];
    const category = faker.number.int({ min: 1, max: 7 });
    const inicio = Date.now();
    let plate = '';
    let verificacionPlaca = 'No verificada';
    try {
      if (!epc) throw new Error('No hay EPC disponible para este vehículo');
      const confirmada = await confirmarPlaca(placasReservadas[i], placasUsadas);
      plate = confirmada.placa;
      verificacionPlaca = describirVerificacionPlaca(plate, confirmada.descartadas);
      const datos: DatosEnrolamiento = { plate, category, account, epc };
      const response = await enrolarVehiculo(ctx, token, datos);
      const responseBody = await response.json().catch(async () => await response.text().catch(() => ''));
      const ok = response.ok();
      intentos.push({
        intento: i + 1, plate, epc, category, account,
        http: response.status(),
        ok,
        mensaje: ok ? 'Enrolado' : mensajeDeRespuesta(responseBody) || `HTTP ${response.status()}`,
        verificacionPlaca,
        duracionMs: Date.now() - inicio,
        requestBody: datos,
        responseBody,
      });
    } catch (e) {
      intentos.push({
        intento: i + 1, plate, epc: epc ?? '', category, account,
        http: 0, ok: false,
        mensaje: (e as Error).message,
        verificacionPlaca,
        duracionMs: Date.now() - inicio,
        requestBody: null,
        responseBody: null,
      });
    }
  }

  return { identifier, account, intentos };
}

// Versión autónoma para el CLI (scripts/agregar-vehiculo.ts): crea su propio
// contexto HTTP y toma EPCs libres de Oracle.
export async function agregarVehiculos(identifier: string, cantidad: number): Promise<ResultadoAgregarVehiculos> {
  const ctx = await request.newContext(usoCompartido);
  try {
    const epcs = (await obtenerEpcsDisponibles()).slice(0, cantidad);
    return await enrolarVehiculosUsuario(ctx, { identifier, cantidad, epcs });
  } finally {
    await ctx.dispose();
  }
}
