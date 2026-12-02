// Recarga de saldo a una cuenta a través del FRONT de Vía Rápida (no hay API
// directa): login en el portal → Recargas → valor + cuenta → PSE → banco de
// pruebas BANKA (ePayco/PSE desarrollo) → Pagar → Regresar al comercio →
// lectura del detalle de la recarga.
//
// En el ambiente de pruebas el banco aprueba el pago de inmediato, pero en
// Vía Rápida la recarga queda "Pendiente" hasta que un job de conciliación la
// aprueba (asíncrono). Por eso el resultado distingue el estado en el banco
// (aprobación PSE) del estado en Vía Rápida al momento de volver al comercio.
//
// Lo usan runner/crear-usuarios.spec.ts (flag RECARGAR) y scripts/recargar.ts.
import * as fs from 'fs';
import * as path from 'path';
import type { Browser, Page } from '@playwright/test';
import { servidorActivo } from '../config/servidores';
import { CONFIG } from '../../config';

export interface DatosRecarga {
  identifier: string;
  password: string;
  valor: number;
  // Cuenta a recargar. Si se omite se usa la primera cuenta del combo.
  cuenta?: string;
}

export interface ResultadoRecarga {
  identifier: string;
  cuenta: string;
  valor: number;
  // true si el banco de pruebas aprobó el pago (hay número de aprobación).
  ok: boolean;
  aprobacionBanco: string;   // número de aprobación de BANKA
  transaccionPse: string;    // transactionid de PSE
  cus: string;               // "Transacción / CUS" en el detalle de Vía Rápida
  ticketOfficeId: string;    // id de la recarga en Vía Rápida (URL del detalle)
  estadoViaRapida: string;   // estado en Vía Rápida al volver (normalmente "Pendiente")
  codigoAutorizacion: string;
  mensaje: string;
  pasoFallido?: string;      // paso en el que se detuvo, si falló
  captura?: string;          // ruta del screenshot si falló
  duracionMs: number;
}

const TIMEOUT_PASO = 60_000;

function urlFront(): string {
  const srv = servidorActivo();
  if (!srv.frontURL) {
    throw new Error(`El servidor ${srv.nombre} no tiene frontURL configurada (src/config/servidores.ts)`);
  }
  return srv.frontURL;
}

async function login(page: Page, identifier: string, password: string): Promise<void> {
  await page.goto(urlFront(), { waitUntil: 'networkidle', timeout: TIMEOUT_PASO });
  await page.getByRole('textbox', { name: 'No. de Identificación*' }).fill(identifier);
  await page.getByRole('textbox', { name: 'Contraseña*' }).fill(password);
  await page.locator('#check').check();
  // El reCAPTCHA está deshabilitado en el backend de pruebas, pero el front
  // mantiene el botón deshabilitado: se habilita manualmente.
  const boton = page.getByRole('button', { name: 'Ingresa ahora' });
  await boton.evaluate((b) => b.removeAttribute('disabled'));
  await boton.click();
  try {
    await page.waitForURL(/dashboard-app/, { timeout: 30_000 });
  } catch {
    const texto = (await page.locator('body').innerText()).replace(/\s+/g, ' ').slice(0, 300);
    throw new Error(`El login no llegó al dashboard. Página: ${texto}`);
  }
  await page.waitForLoadState('networkidle');
}

async function abrirRecargas(page: Page): Promise<void> {
  try {
    await page.getByRole('button', { name: 'Recarga en linea' }).click({ timeout: 10_000 });
  } catch {
    // Algún pop-up (p. ej. política de datos) puede tapar el botón: ir directo a la ruta.
    await page.goto(urlFront() + 'account-recharges-app');
  }
  await page.waitForURL(/account-recharges-app/, { timeout: TIMEOUT_PASO });
  await page.waitForLoadState('networkidle');
}

async function elegirValorYCuenta(page: Page, valor: number, cuenta?: string): Promise<string> {
  const comboValor = page.locator('select[formcontrolname="rechargeValue"]');
  const valoresLista = await comboValor.locator('option').evaluateAll((ops) =>
    ops.map((o) => (o as HTMLOptionElement).value).filter(Boolean)
  );
  if (valoresLista.includes(String(valor))) {
    await comboValor.selectOption(String(valor));
  } else {
    // "Otro Valor": casilla que habilita el campo numérico.
    const form = comboValor.locator('xpath=ancestor::form[1]');
    await form.locator('input[type="checkbox"]').check();
    await page.locator('input[formcontrolname="otherRechargeValue"]').fill(String(valor));
  }

  const comboCuenta = page.locator('select[formcontrolname="clientAccount"]');
  const cuentas = await comboCuenta.locator('option').evaluateAll((ops) =>
    ops.map((o) => (o as HTMLOptionElement).value).filter(Boolean)
  );
  if (cuentas.length === 0) throw new Error('El usuario no tiene cuentas disponibles para recargar');
  const elegida = cuenta ?? cuentas[0];
  if (!cuentas.includes(elegida)) {
    throw new Error(`La cuenta ${elegida} no está en el combo de recargas (disponibles: ${cuentas.join(', ')})`);
  }
  await comboCuenta.selectOption(elegida);
  return elegida;
}

async function pagarEnBanco(page: Page, emailCliente: string, telefonoCliente: string) {
  const pse = CONFIG.RECARGA_PSE;
  await page.locator('button[title="Recarga PSE"]').click();
  await page.getByRole('button', { name: 'Aceptar' }).click();
  await page.waitForURL(/bank-list/, { timeout: TIMEOUT_PASO });
  await page.waitForLoadState('networkidle');
  await page.locator('#bank').selectOption({ label: pse.banco });
  await page.getByRole('button', { name: 'Continuar' }).click();

  // PSE desarrollo redirige al banco de pruebas.
  await page.waitForURL(/pse\.com\.co\/banka/i, { timeout: TIMEOUT_PASO });
  await page.waitForLoadState('networkidle');
  const transaccionPse = new URL(page.url()).searchParams.get('transactionid') ?? '';
  await page.locator('#id_type').selectOption(pse.bancoTipoDocumento);
  await page.locator('#identification').fill(pse.bancoUsuario);
  await page.locator('#password').fill(pse.bancoPassword);
  await page.locator('#send').click();

  await page.waitForURL(/authorize/, { timeout: TIMEOUT_PASO });
  await page.locator('#cuentaAhorro').check();
  await page.locator('#payerId').fill(pse.pagadorId);
  await page.locator('#accountLastFourDigits').fill(pse.ultimos4Cuenta);
  await page.locator('#email').fill(emailCliente);
  await page.locator('#cellPhoneNumber').fill(telefonoCliente.slice(0, 10));
  await page.locator('#pagar').click();

  const regresar = page.getByRole('button', { name: 'Regresar al Comercio' });
  await regresar.waitFor({ timeout: 90_000 });
  const texto = await page.locator('body').innerText();
  const aprobacionBanco = texto.match(/N[úu]mero de Aprobaci[óo]n\s*(\d+)/i)?.[1] ?? '';
  const resumenBanco = texto.replace(/\s+/g, ' ').match(/Resultado de su transacci[óo]n.*?(?=Regresar al Comercio|$)/i)?.[0] ?? '';
  await regresar.click();
  return { transaccionPse, aprobacionBanco, resumenBanco };
}

async function campoDetalle(page: Page, etiqueta: string): Promise<string> {
  const input = page.getByText(etiqueta, { exact: false }).first().locator('xpath=following::input[1]');
  return (await input.inputValue().catch(() => '')).trim();
}

async function leerDetalle(page: Page) {
  await page.waitForURL(/account-recharges-app\/detalle/, { timeout: TIMEOUT_PASO });
  await page.waitForLoadState('networkidle');
  await page.getByText('Estado de la transacción').first().waitFor({ timeout: TIMEOUT_PASO });
  return {
    ticketOfficeId: new URL(page.url().replace('#/', '')).searchParams.get('TicketOfficeID') ?? '',
    cus: await campoDetalle(page, 'Transacción / CUS'),
    estadoViaRapida: await campoDetalle(page, 'Estado de la transacción'),
    codigoAutorizacion: await campoDetalle(page, 'Código de autorización'),
  };
}

// Ejecuta una recarga completa en un contexto de navegador propio. No lanza
// por errores del flujo: los devuelve en el resultado (con el paso fallido y
// un screenshot si se indica `capturasDir`).
export async function recargarPse(
  browser: Browser,
  datos: DatosRecarga,
  capturasDir?: string
): Promise<ResultadoRecarga> {
  const inicio = Date.now();
  const resultado: ResultadoRecarga = {
    identifier: datos.identifier,
    cuenta: datos.cuenta ?? '',
    valor: datos.valor,
    ok: false,
    aprobacionBanco: '',
    transaccionPse: '',
    cus: '',
    ticketOfficeId: '',
    estadoViaRapida: '',
    codigoAutorizacion: '',
    mensaje: '',
    duracionMs: 0,
  };

  const ctx = await browser.newContext({ ignoreHTTPSErrors: true, viewport: { width: 1366, height: 900 } });
  const page = await ctx.newPage();
  page.setDefaultTimeout(TIMEOUT_PASO);
  let paso = 'login en el front';
  try {
    await login(page, datos.identifier, datos.password);

    paso = 'abrir recargas';
    await abrirRecargas(page);
    const email = await page.locator('input[formcontrolname="clientEmail"]').inputValue();
    const telefono = await page.locator('input[formcontrolname="clientPhone"]').inputValue();

    paso = 'elegir valor y cuenta';
    resultado.cuenta = await elegirValorYCuenta(page, datos.valor, datos.cuenta);

    paso = 'pago PSE en banco de pruebas';
    const banco = await pagarEnBanco(page, email, telefono);
    resultado.transaccionPse = banco.transaccionPse;
    resultado.aprobacionBanco = banco.aprobacionBanco;

    paso = 'detalle de la recarga';
    Object.assign(resultado, await leerDetalle(page));

    resultado.ok = Boolean(banco.aprobacionBanco);
    resultado.mensaje = resultado.ok
      ? `Pago aprobado por el banco (aprobación ${banco.aprobacionBanco}); en Vía Rápida: ${resultado.estadoViaRapida || 'sin estado'}`
      : `El banco no aprobó el pago: ${banco.resumenBanco || 'sin detalle'}`;
  } catch (e) {
    resultado.ok = false;
    resultado.pasoFallido = paso;
    resultado.mensaje = `Falló en "${paso}": ${(e as Error).message.split('\n')[0]}`;
    if (capturasDir) {
      fs.mkdirSync(capturasDir, { recursive: true });
      const archivo = path.join(capturasDir, `recarga_${datos.identifier}_${Date.now()}.png`);
      await page.screenshot({ path: archivo, fullPage: true }).catch(() => {});
      resultado.captura = archivo;
    }
  } finally {
    resultado.duracionMs = Date.now() - inicio;
    await ctx.close();
  }
  return resultado;
}
