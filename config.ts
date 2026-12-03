import type { FormatoPlaca } from './src/generators/userGenerator';
import { servidorActivo } from './src/config/servidores';

// Modo de creación del runner masivo (runner/crear-usuarios.spec.ts):
//  - 'con-vehiculo' : el vehículo (plate/category/epc) viaja en el mismo POST usersCl.
//  - 'sin-vehiculo' : se crea solo el usuario; plate/category/epc se omiten del body.
//  - 'enrolamiento' : se crea el usuario sin vehículo y luego se le enrolan
//                     VEHICULOS_POR_USUARIO vehículos
//                     (login + POST vehicles-manager/api/v1/vehiclesCl/add).
export const MODOS_CREACION = ['con-vehiculo', 'sin-vehiculo', 'enrolamiento'] as const;
export type ModoCreacion = (typeof MODOS_CREACION)[number];

export const PROVEEDORES_CORREO = ['mailtm', 'yopmail'] as const;
const PROVEEDOR_CORREO = (process.env.CORREO_PROVEEDOR || 'mailtm').toLowerCase() as (typeof PROVEEDORES_CORREO)[number];
if (!PROVEEDORES_CORREO.includes(PROVEEDOR_CORREO)) {
  throw new Error(`CORREO_PROVEEDOR inválido: "${process.env.CORREO_PROVEEDOR}" (usa ${PROVEEDORES_CORREO.join(' | ')})`);
}

// Lectura de overrides por variable de entorno (los define `npm run masivo`,
// ver scripts/masivo.ts). Si no hay variable se usa el valor por defecto.
function envEntero(nombre: string, porDefecto: number): number {
  const valor = process.env[nombre];
  if (valor === undefined || valor === '') return porDefecto;
  const n = Number(valor);
  if (!Number.isInteger(n) || n < 0) {
    throw new Error(`${nombre}="${valor}" debe ser un entero >= 0`);
  }
  return n;
}

function envModo(porDefecto: ModoCreacion): ModoCreacion {
  const valor = process.env.MODO;
  if (!valor) return porDefecto;
  if (!(MODOS_CREACION as readonly string[]).includes(valor)) {
    throw new Error(`MODO="${valor}" no reconocido. Valores válidos: ${MODOS_CREACION.join(', ')}`);
  }
  return valor as ModoCreacion;
}

export const CONFIG = {
  // --- Modo de creación (ver arriba). Override: MODO=... ---
  MODO: envModo('con-vehiculo'),

  // --- Cantidad de usuarios a generar. Override: TOTAL_NATURAL / TOTAL_JURIDICO ---
  TOTAL_NATURAL: envEntero('TOTAL_NATURAL', 5),   // Personas naturales (CC)
  TOTAL_JURIDICO: envEntero('TOTAL_JURIDICO', 5), // Personas jurídicas (NIT)

  // --- Vehículos a enrolar a cada usuario creado (solo MODO 'enrolamiento') ---
  // Total de la corrida = usuarios × VEHICULOS_POR_USUARIO. Override: VEHICULOS_POR_USUARIO.
  VEHICULOS_POR_USUARIO: envEntero('VEHICULOS_POR_USUARIO', 1),

  // --- Recarga de saldo por el front (PSE / ePayco de pruebas), ver src/recargas/ ---
  // RECARGAR: si el runner recarga la cuenta de cada usuario creado. Override: RECARGAR=true.
  RECARGAR: process.env.RECARGAR === 'true',
  // Valor en pesos. Si coincide con un valor del combo ($30.000, $80.000,
  // $100.000, $150.000) se elige de la lista; si no, se usa "Otro Valor".
  // Override: RECARGA_VALOR.
  RECARGA_VALOR: envEntero('RECARGA_VALOR', 30000),
  RECARGA_PSE: {
    banco: 'BANKA',               // banco de pruebas de PSE
    bancoTipoDocumento: '1',      // 1 = Cédula de ciudadanía (login del banco)
    bancoUsuario: '123456',       // credenciales de prueba ePayco/PSE
    bancoPassword: '1',
    pagadorId: '123456',
    ultimos4Cuenta: '3892',       // cuenta de ahorros de pruebas de BANKA
  },
  // Mostrar el navegador durante la recarga (depuración). Override: RECARGA_HEADED=true.
  RECARGA_HEADED: process.env.RECARGA_HEADED === 'true',

  // --- Correo de los usuarios de prueba: buzones mail.tm (src/correo/mailTm.ts) ---
  // Cada usuario creado recibe un buzón propio en mail.tm, legible por API, para
  // capturar el código que PSE envía a un pagador nuevo. `dominio` es el que
  // ofrece mail.tm (consultar https://api.mail.tm/domains); si cambia, el
  // runner usa el vigente automáticamente. Override: CORREO_DOMINIO.
  // Si el equipo no tiene salida a mail.tm (red corporativa), usar
  // CORREO_PROVEEDOR=yopmail: correos @yopmail.com, sin buzón por API, y el
  // código de PSE se escribe a mano en la recarga (--headed).
  CORREO: {
    proveedor: PROVEEDOR_CORREO,
    dominio: process.env.CORREO_DOMINIO || (PROVEEDOR_CORREO === 'yopmail' ? 'yopmail.com' : 'euploading.com'),
    password: 'QaViaRapida#2026', // contraseña común de los buzones (no es la de Vía Rápida)
  },

  // --- Enrolamiento automático: espera a que la cuenta aparezca en TB_ACCOUNT ---
  ENROLAMIENTO_REINTENTOS_CUENTA: 5,
  ENROLAMIENTO_ESPERA_CUENTA_MS: 2000,

  // --- Rango de letras iniciales de la placa ---
  // Cascada automáticamente desde el servidor activo (variable de entorno
  // SERVIDOR, ver src/config/servidores.ts) — cada Vía Rápida tiene su propio
  // rango asignado para no duplicar placas entre servidores. Para forzar un
  // rango distinto al de la tabla de servidores, sobreescribe el valor aquí
  // directamente (ej. { desde: 'A', hasta: 'Z' } o null para cualquier letra).
  RANGO_LETRA_INICIAL_PLACA: servidorActivo().rangoLetraInicialPlaca as { desde: string; hasta: string } | null,

  // --- Formatos de placa habilitados, como expresiones regulares (se elige una al azar por placa) ---
  // Para forzar un solo formato, dejar un único elemento, ej. [/^[A-Z][0-9]{5}$/].
  FORMATOS_PLACA: [
    /^[A-Z]{3}[0-9]{3}$/,
    // /^[A-Z][0-9]{7}$/,
  ] as FormatoPlaca[],

  // --- Campos fijos del API ---
  ADVISOR_ID: '1049625159',
  PASSWORD: 'Thoma$2025',
  FISCAL_RESPONS: '2',

  // --- Código DIAN de Colombia (país) ---
  COLOMBIA_CODE: 169,
};
