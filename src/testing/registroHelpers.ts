// Helpers compartidos entre suites que SÍ crean registros reales
// (tests/crear-usuarios.spec.ts, tests/casos-positivos/*): validación de
// formato antes de enviar y aseguramiento de unicidad contra Oracle
// (placa en TAG, identificador/email en CONTACTS).
import {
  generarPlaca,
  generarIdentificadorNatural,
  generarIdentificadorJuridico,
  generarEmailNatural,
  generarEmailJuridico,
  RegistroUsuario,
} from '../generators/userGenerator';
import { placaExiste, identificadorExiste, emailExiste } from '../db/oracle';
import { validarIdentificador } from '../validators/identificador';
import { validarEmail } from '../validators/email';
import { CONFIG } from '../../config';

export const MAX_INTENTOS_PLACA = 50;
export const MAX_INTENTOS_CONTACTO = 50;

export type AttachFn = (name: string, opts: { contentType: string; body: Buffer }) => Promise<void>;

// Valida el FORMATO del identificador y del email generados antes de enviar
// la petición (defensivo: el generador ya debería producir datos válidos,
// pero esto detecta regresiones sin necesidad de llegar hasta el API).
export function validarFormatoRegistro(registro: RegistroUsuario): void {
  const resultadoId = validarIdentificador(registro.documentType, registro.identifier);
  if (!resultadoId.valido) {
    throw new Error(`Identificador generado inválido: ${resultadoId.error}`);
  }
  const resultadoEmail = validarEmail(registro.email);
  if (!resultadoEmail.valido) {
    throw new Error(`Email generado inválido: ${resultadoEmail.error}`);
  }
}

export interface PlacaDescartada {
  placa: string;
  motivo: 'existe en TAG' | 'repetida en la corrida';
}

// Texto legible de la verificación de placa, para los reportes.
export function describirVerificacionPlaca(placa: string, descartadas: PlacaDescartada[]): string {
  if (descartadas.length === 0) return `Placa ${placa} libre en TAG`;
  const detalle = descartadas.map((d) => `${d.placa} (${d.motivo})`).join(', ');
  return `Placa ${placa} libre en TAG; descartadas: ${detalle}`;
}

// Garantiza que la placa sea NUEVA antes de enviarla al API: si ya existe en
// TAG (VEHICLELICENCEPLATENUMBER) o ya se usó en esta corrida, genera otra
// (respetando FORMATOS_PLACA y RANGO_LETRA_INICIAL_PLACA) y vuelve a consultar.
// Devuelve la placa libre y las placas descartadas. Si `placasUsadas` se
// pasa, la placa final se registra ahí.
export async function obtenerPlacaNueva(
  placaInicial: string,
  placasUsadas?: Set<string>
): Promise<{ placa: string; descartadas: PlacaDescartada[] }> {
  const descartadas: PlacaDescartada[] = [];
  let placa = placaInicial;
  for (;;) {
    let motivo: PlacaDescartada['motivo'] | null = null;
    if (placasUsadas?.has(placa)) motivo = 'repetida en la corrida';
    else if (await placaExiste(placa)) motivo = 'existe en TAG';
    if (!motivo) break;

    descartadas.push({ placa, motivo });
    if (descartadas.length > MAX_INTENTOS_PLACA) {
      throw new Error(`No se pudo generar una placa nueva tras ${MAX_INTENTOS_PLACA} intentos (¿rango de letras agotado?)`);
    }
    const anterior = placa;
    placa = generarPlaca(CONFIG.RANGO_LETRA_INICIAL_PLACA, CONFIG.FORMATOS_PLACA);
    console.warn(`↻ Placa ${anterior} descartada (${motivo}), regenerando → ${placa}`);
  }
  placasUsadas?.add(placa);
  return { placa, descartadas };
}

// Variante para el alta con vehículo (usersCl): actualiza registro.plate y
// devuelve la descripción de la verificación.
export async function asegurarPlacaUnica(
  registro: RegistroUsuario,
  attach: AttachFn,
  placasUsadas?: Set<string>
): Promise<string> {
  const { placa, descartadas } = await obtenerPlacaNueva(registro.plate, placasUsadas);
  registro.plate = placa;
  if (descartadas.length > 0) {
    await attach('Placas descartadas por duplicado', {
      contentType: 'text/plain',
      body: Buffer.from(descartadas.map((d) => `${d.placa}: ${d.motivo}`).join('\n') + `\nPlaca final: ${placa}`),
    });
  }
  return describirVerificacionPlaca(placa, descartadas);
}

// Regenera el identificador y/o el email del registro mientras ya existan en
// CONTACTS (campos USER_ID y EMAIL respectivamente). Evita enviar al API
// datos de prueba que colisionarían con contactos ya existentes.
export interface ResultadoVerificacionContacto {
  identificadorOriginal: string;
  emailOriginal: string;
  intentosId: number;     // veces que el identificador ya existía en CONTACTS
  intentosEmail: number;  // veces que el email ya existía en CONTACTS
}

// Texto legible de la verificación, para los reportes.
export function describirVerificacion(v: ResultadoVerificacionContacto, registro: RegistroUsuario): string {
  const partes: string[] = [];
  partes.push(v.intentosId === 0
    ? 'Documento libre en CONTACTS'
    : `Documento ${v.identificadorOriginal} ya existía → regenerado a ${registro.identifier} (${v.intentosId} intento(s))`);
  partes.push(v.intentosEmail === 0
    ? 'email libre'
    : `email ${v.emailOriginal} ya existía → regenerado a ${registro.email} (${v.intentosEmail} intento(s))`);
  return partes.join('; ');
}

// Verifica contra CONTACTS que el usuario sea NUEVO: si el documento
// (USER_ID) o el email ya están registrados, regenera solo ese dato y vuelve
// a consultar, hasta obtener valores libres.
export async function asegurarContactoUnico(registro: RegistroUsuario, attach: AttachFn): Promise<ResultadoVerificacionContacto> {
  const identificadorOriginal = registro.identifier;
  const emailOriginal = registro.email;
  let intentosId = 0;
  while (await identificadorExiste(registro.identifier)) {
    intentosId++;
    if (intentosId > MAX_INTENTOS_CONTACTO) {
      throw new Error(
        `No se pudo generar un identificador único para ${registro.documentType} tras ${MAX_INTENTOS_CONTACTO} intentos`
      );
    }
    const anterior = registro.identifier;
    registro.identifier = registro.documentType === 'NIT' ? generarIdentificadorJuridico() : generarIdentificadorNatural();
    console.warn(`↻ Identificador duplicado en CONTACTS (${anterior}), regenerando → ${registro.identifier}`);
  }

  let intentosEmail = 0;
  while (await emailExiste(registro.email)) {
    intentosEmail++;
    if (intentosEmail > MAX_INTENTOS_CONTACTO) {
      throw new Error(
        `No se pudo generar un email único para ${registro.identifier} tras ${MAX_INTENTOS_CONTACTO} intentos`
      );
    }
    const anterior = registro.email;
    const nuevoEmail = registro.documentType === 'NIT'
      ? generarEmailJuridico(registro.firstName)
      : generarEmailNatural(registro.firstName, registro.lastName);
    registro.email = nuevoEmail;
    registro.validEmail = nuevoEmail;
    console.warn(`↻ Email duplicado en CONTACTS (${anterior}), regenerando → ${registro.email}`);
  }

  if (intentosId > 0 || intentosEmail > 0) {
    await attach('Contacto regenerado por duplicado', {
      contentType: 'text/plain',
      body: Buffer.from(
        `Identificador: ${intentosId} intento(s) → ${registro.identifier}\nEmail: ${intentosEmail} intento(s) → ${registro.email}`
      ),
    });
  }
  return { identificadorOriginal, emailOriginal, intentosId, intentosEmail };
}
