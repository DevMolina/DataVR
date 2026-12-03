import { normalizarParteLocal } from '../correo/mailTm';
import { faker } from '@faker-js/faker';
import RandExp from 'randexp';
import { calcularDvDian } from '../utils/dian';
import { munDep } from '../data/locations';
import { CONFIG } from '../../config';

export interface RegistroUsuario {
  address: string;
  country: number;
  department: string;
  documentType: string;
  email: string;
  firstName: string;
  identifier: string;
  lastName: string;
  legalRepresentativeId: string | null;
  legalRepresentativeName: string | null;
  locationId: string;
  optionalPhone: string | null;
  password: string;
  passwordConfirm: string;
  advisorId: string;
  fiscalRespons: string;
  naturalnessCompany: number;
  personType: number;
  phone: string;
  validEmail: string;
  plate: string;
  category: number;
  epc: string;
}

export interface RangoLetraInicial {
  desde: string;
  hasta: string;
}

// Cada formato es una expresión regular que describe una forma válida de placa.
// Por defecto: 3 letras + 3 números (ABC123) y 1 letra + 5 números (A12345).
export type FormatoPlaca = RegExp;

const FORMATOS_POR_DEFECTO: FormatoPlaca[] = [
  /^[A-Z]{3}[0-9]{3}$/,
  /^[A-Z][0-9]{5}$/,
];

const MAX_INTENTOS_FORMATO = 500;

// ---- Helpers de generación ----

function generarDesdeRegex(regex: RegExp): string {
  const randexp = new RandExp(regex);
  // randexp usa Math.random() por defecto, que NO respeta faker.seed(). Eso
  // desincroniza el resto de las llamadas a faker entre el proceso que lista
  // los tests y el worker que los ejecuta (títulos generados distinto en cada
  // uno → "Test not found in the worker process"). Se enruta su aleatoriedad
  // por el RNG sembrado de faker para que todo quede determinista.
  randexp.randInt = (min, max) => faker.number.int({ min, max });
  return randexp.gen();
}

function primeraLetraEnRango(placa: string, { desde, hasta }: RangoLetraInicial): boolean {
  const codigo = placa.charAt(0).toUpperCase().charCodeAt(0);
  return codigo >= desde.toUpperCase().charCodeAt(0) && codigo <= hasta.toUpperCase().charCodeAt(0);
}

export function generarPlaca(
  rangoLetraInicial?: RangoLetraInicial | null,
  formatos: FormatoPlaca[] = FORMATOS_POR_DEFECTO
): string {
  if (formatos.length === 0) {
    throw new Error('FORMATOS_PLACA no puede ser una lista vacía');
  }
  if (rangoLetraInicial) {
    const { desde, hasta } = rangoLetraInicial;
    if (!/^[A-Za-z]$/.test(desde) || !/^[A-Za-z]$/.test(hasta)) {
      throw new Error('RANGO_LETRA_INICIAL_PLACA debe tener "desde" y "hasta" como una sola letra cada uno');
    }
    if (desde.toUpperCase().charCodeAt(0) > hasta.toUpperCase().charCodeAt(0)) {
      throw new Error('RANGO_LETRA_INICIAL_PLACA: "desde" debe ser alfabéticamente menor o igual que "hasta"');
    }
  }

  let placa: string;
  let intentos = 0;
  do {
    intentos++;
    if (intentos > MAX_INTENTOS_FORMATO) {
      throw new Error(
        `No fue posible generar una placa que cumpla FORMATOS_PLACA y RANGO_LETRA_INICIAL_PLACA tras ${MAX_INTENTOS_FORMATO} intentos. ` +
        'Verifica que al menos un formato admita una letra en la primera posición dentro del rango configurado.'
      );
    }
    const formato = faker.helpers.arrayElement(formatos);
    placa = generarDesdeRegex(formato);
  } while (rangoLetraInicial && !primeraLetraEnRango(placa, rangoLetraInicial));

  return placa;
}

function generarDocumento(length: number): string {
  const primerDigito = faker.number.int({ min: 1, max: 9 }).toString();
  return primerDigito + faker.string.numeric({ length: length - 1 });
}

// ---- Generación de identificador / email por separado ----
// Se exportan para poder regenerar solo el campo que resulte duplicado en
// CONTACTS (ver asegurarContactoUnico en tests/crear-usuarios.spec.ts) sin
// tener que descartar el resto del registro ya generado.

export function generarIdentificadorNatural(): string {
  return generarDocumento(10);
}

export function generarIdentificadorJuridico(): string {
  const nit = generarDocumento(9);
  const dv = calcularDvDian(nit);
  return `${nit}${dv}`;
}

// Correos en el dominio de mail.tm (CONFIG.CORREO.dominio): parte local solo
// con minúsculas y números porque mail.tm elimina los puntos. El buzón se crea
// en tiempo de ejecución con prepararBuzon() (src/correo/mailTm.ts).
function emailMailTm(base: string): string {
  const local = normalizarParteLocal(base).slice(0, 20) || 'usuario';
  return `${local}${faker.string.numeric(6)}@${CONFIG.CORREO.dominio}`;
}

export function generarEmailNatural(firstName: string, lastName: string): string {
  return emailMailTm(`${firstName}${lastName}`);
}

export function generarEmailJuridico(razonSocial: string): string {
  return emailMailTm(razonSocial);
}

function generarTelefono(): string {
  return '3' + faker.string.numeric({ length: 9 });
}

function removerAcentos(texto: string): string {
  return texto.normalize('NFD').replace(/[̀-ͯ]/g, '');
}

function elegirDepMun(): { dep: string; mun: string } {
  const deps = Object.keys(munDep);
  const dep = faker.helpers.arrayElement(deps);
  const mun = faker.helpers.arrayElement(munDep[dep]);
  return { dep, mun };
}

export function generarPersonaNatural(epc: string): RegistroUsuario {
  const firstName = removerAcentos(faker.person.firstName());
  const lastName = removerAcentos(faker.person.lastName());
  const identifier = generarIdentificadorNatural();
  const email = generarEmailNatural(firstName, lastName);
  const { dep, mun } = elegirDepMun();

  return {
    address: faker.location.streetAddress(),
    country: CONFIG.COLOMBIA_CODE,
    department: dep,
    documentType: 'CC',
    email,
    firstName,
    identifier,
    lastName,
    legalRepresentativeId: null,
    legalRepresentativeName: null,
    locationId: dep + mun,   // Código DANE completo: ej. "05001"
    optionalPhone: null,
    password: CONFIG.PASSWORD,
    passwordConfirm: CONFIG.PASSWORD,
    advisorId: CONFIG.ADVISOR_ID,
    fiscalRespons: CONFIG.FISCAL_RESPONS,
    naturalnessCompany: 0,
    personType: 1,
    phone: generarTelefono(),
    validEmail: email,
    plate: generarPlaca(CONFIG.RANGO_LETRA_INICIAL_PLACA, CONFIG.FORMATOS_PLACA),
    category: faker.number.int({ min: 1, max: 7 }),
    epc,
  };
}

export function generarPersonaJuridica(epc: string): RegistroUsuario {
  const razonSocial = removerAcentos(faker.company.name()).replace(/,/g, ' ');
  const representante = removerAcentos(faker.person.fullName());
  const identifier = generarIdentificadorJuridico();
  const email = generarEmailJuridico(razonSocial);
  const { dep, mun } = elegirDepMun();

  return {
    address: faker.location.streetAddress(),
    country: CONFIG.COLOMBIA_CODE,
    department: dep,
    documentType: 'NIT',
    email,
    firstName: razonSocial,
    identifier,
    lastName: '',
    legalRepresentativeId: faker.string.numeric({ length: 10 }),
    legalRepresentativeName: representante,
    locationId: dep + mun,
    optionalPhone: null,
    password: CONFIG.PASSWORD,
    passwordConfirm: CONFIG.PASSWORD,
    advisorId: CONFIG.ADVISOR_ID,
    fiscalRespons: CONFIG.FISCAL_RESPONS,
    naturalnessCompany: 1,
    personType: 2,
    phone: generarTelefono(),
    validEmail: email,
    plate: generarPlaca(CONFIG.RANGO_LETRA_INICIAL_PLACA, CONFIG.FORMATOS_PLACA),
    category: faker.number.int({ min: 1, max: 7 }),
    epc,
  };
}

// ---- Función principal exportada ----

// Un registro por usuario. El EPC del registro (usado solo en MODO
// 'con-vehiculo') se asigna por índice; si hay menos EPCs que usuarios se
// reutilizan en ciclo.
export function generarRegistros(epcs: string[]): RegistroUsuario[] {
  const registros: RegistroUsuario[] = [];
  const epcPara = (i: number) => (epcs.length > 0 ? epcs[i % epcs.length] : '');

  for (let i = 0; i < CONFIG.TOTAL_NATURAL; i++) {
    registros.push(generarPersonaNatural(epcPara(i)));
  }
  for (let i = 0; i < CONFIG.TOTAL_JURIDICO; i++) {
    registros.push(generarPersonaJuridica(epcPara(CONFIG.TOTAL_NATURAL + i)));
  }

  // Mezclar para que naturales y jurídicas no queden agrupadas
  return faker.helpers.shuffle(registros);
}

// Body del POST usersCl sin datos de vehículo (MODO 'sin-vehiculo' y
// 'enrolamiento'): se omiten plate, category y epc.
type CamposVehiculo = 'plate' | 'category' | 'epc';

export function sinVehiculo<T extends Pick<RegistroUsuario, CamposVehiculo>>(registro: T): Omit<T, CamposVehiculo> {
  const { plate: _p, category: _c, epc: _e, ...resto } = registro;
  return resto;
}
