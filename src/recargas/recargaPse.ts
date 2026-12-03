// Recarga de saldo a una cuenta a través del FRONT de Vía Rápida (no hay API
// directa): login en el portal → cierre de pop-ups (política de datos, SOAT)
// → "Recarga en linea" → [usuario nuevo: formulario "Actualización de datos
// personales"] → valor + cuenta → PSE → banco de pruebas BANKA (ePayco/PSE
// desarrollo) → Pagar → Regresar al comercio → lectura del detalle.
//
// Usuario nuevo: mientras no tenga dirección/municipio registrados, "Recarga en
// linea" abre el formulario de actualización de datos en vez de la página de
// recargas. El formulario se alimenta de:
//   GET ubication-manager/api/v1/countries | Departments/list | municipalities
//   GET settings-users/api/v1/nomenclatureDian?filter={"TYPE":"1..4"} (dirección DIAN)
//   GET settings-users/api/v1/fiscalRespons
// y guarda con PUT settings-users/api/v1/usersCl/{id}. Ojo: locationId es el
// `code` interno de /municipalities (ej. 79 = MEDELLIN), NO el código DANE.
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
  actualizoDatos: boolean;   // true si hubo que llenar el formulario de datos personales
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

// Cierra los pop-ups que aparecen tras el login (con retardo variable):
// política de datos personales (SweetAlert) y publicidad SOAT (ngb-modal).
async function cerrarPopups(page: Page, duracionMs = 12_000): Promise<void> {
  const politica = page.locator('.swal2-popup button.swal2-confirm');
  const publicidad = page.locator('.modal-add-service-ad button[aria-label="Cerrar"]');
  const fin = Date.now() + duracionMs;
  while (Date.now() < fin) {
    if (await politica.first().isVisible().catch(() => false)) await politica.first().click().catch(() => {});
    if (await publicidad.first().isVisible().catch(() => false)) await publicidad.first().click().catch(() => {});
    await page.waitForTimeout(500);
  }
}

function aleatorio<T>(lista: T[]): T {
  return lista[Math.floor(Math.random() * lista.length)];
}

async function opcionesValidas(page: Page, selector: string): Promise<string[]> {
  return page.locator(selector).locator('option').evaluateAll((ops) =>
    ops.map((o) => (o as HTMLOptionElement).value).filter((v) => v && !/^\d+:\s*(null|undefined)$/.test(v))
  );
}

// Llena y envía "Actualización de datos personales" (usuario nuevo). Solo toca
// los campos de ubicación/dirección; nombre, celular, email y responsabilidad
// fiscal ya vienen precargados del alta.
async function actualizarDatosPersonales(page: Page): Promise<void> {
  const sel = (fc: string) => `select[formcontrolname="${fc}"]`;
  await page.locator(sel('PAIS')).selectOption({ label: 'COLOMBIA' });
  // El combo de municipios no se filtra por departamento (el API los trae todos
  // con DEPARTMENTCODE null): se elige un departamento y un municipio al azar.
  await page.locator(sel('DEPARTAMENTO')).selectOption(aleatorio(await opcionesValidas(page, sel('DEPARTAMENTO'))));
  await page.locator(sel('LOCATIONID')).selectOption(aleatorio(await opcionesValidas(page, sel('LOCATIONID'))));
  if (!(await page.locator(sel('responsFical')).inputValue().catch(() => ''))) {
    await page.locator(sel('responsFical')).selectOption({ index: 1 });
  }
  // Dirección DIAN: "<tipo vía> <número> <número> <número>", ej. "CL 10 20 30".
  await page.locator('#tipoVia').selectOption({ label: aleatorio(['Calle', 'Carrera']) });
  await page.locator('#numero').fill(String(1 + Math.floor(Math.random() * 120)));
  await page.locator('#numero2').fill(String(1 + Math.floor(Math.random() * 99)));
  await page.locator('#numero3').fill(String(1 + Math.floor(Math.random() * 99)));

  const [resp] = await Promise.all([
    page.waitForResponse((r) => /settings-users\/api\/v1\/usersCl\//.test(r.url()) && r.request().method() === 'PUT', { timeout: TIMEOUT_PASO }),
    page.getByRole('button', { name: 'Actualizar datos' }).click(),
  ]);
  const alerta = page.locator('.swal2-popup');
  await alerta.waitFor({ timeout: TIMEOUT_PASO });
  const texto = (await alerta.innerText()).replace(/\s+/g, ' ').trim();
  await page.locator('.swal2-popup button.swal2-confirm').click().catch(() => {});
  if (!resp.ok() || !/correctamente/i.test(texto)) {
    throw new Error(`No se actualizaron los datos personales (HTTP ${resp.status()}): ${texto}`);
  }
}

// `alActualizar` se invoca si hubo que llenar el formulario de actualización de datos.
async function abrirRecargas(page: Page, alActualizar: () => void): Promise<void> {
  await cerrarPopups(page);
  const formulario = page.getByRole('button', { name: 'Actualizar datos' });
  for (let intento = 0; intento < 2; intento++) {
    // Un pop-up tardío puede tapar el botón: se reintenta cerrando pop-ups.
    const boton = page.getByRole('button', { name: /Recarga\s*en l[ií]nea/ }).first();
    for (let i = 0; ; i++) {
      try { await boton.click({ timeout: 5_000 }); break; } catch (e) {
        if (i >= 5) throw e;
        await cerrarPopups(page, 2_000);
      }
    }
    let destino: 'recargas' | 'formulario' | null = null;
    for (const fin = Date.now() + TIMEOUT_PASO; !destino && Date.now() < fin; await page.waitForTimeout(500)) {
      if (/account-recharges-app/.test(page.url())) destino = 'recargas';
      else if (await formulario.isVisible().catch(() => false)) destino = 'formulario';
    }
    if (!destino) throw new Error('"Recarga en linea" no abrió recargas ni el formulario de actualización de datos');
    if (destino === 'recargas') {
      await page.waitForLoadState('networkidle');
      // Los datos del cliente se cargan después del token de :8081/authenticate.
      await page.locator('input[formcontrolname="clientEmail"]').waitFor({ state: 'attached' });
      await page.waitForFunction(() => {
        const s = document.querySelector('select[formcontrolname="clientAccount"]') as HTMLSelectElement | null;
        return !!s && Array.from(s.options).some((o) => o.value);
      }, undefined, { timeout: TIMEOUT_PASO }).catch(() => {
        throw new Error('La página de recargas no cargó las cuentas del usuario (revisar POST :8081/authenticate)');
      });
      return;
    }
    await actualizarDatosPersonales(page);
    alActualizar();
    // Al cerrar el formulario queda una capa del modal que intercepta los
    // clics: se recarga el dashboard (la sesión se conserva) y se repite.
    await page.reload({ waitUntil: 'networkidle', timeout: TIMEOUT_PASO });
    await cerrarPopups(page);
  }
  throw new Error('El formulario de actualización de datos sigue apareciendo tras actualizarlos');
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
  const [transaccion] = await Promise.all([
    page.waitForResponse((r) => /transaction\/getTransactionPayment/.test(r.url()), { timeout: TIMEOUT_PASO }),
    page.getByRole('button', { name: 'Continuar' }).click(),
  ]);
  if (!transaccion.ok()) {
    const cuerpo = (await transaccion.text().catch(() => '')).slice(0, 200);
    throw new Error(`El backend no creó la transacción PSE (POST getTransactionPayment HTTP ${transaccion.status()}): ${cuerpo}`);
  }

  // PSE desarrollo (registro.desarrollo.pse.com.co/PSENF) redirige al banco de
  // pruebas. Si el pagador es nuevo para PSE, antes pide validar el correo con
  // un código: ese paso aún no está automatizado.
  try {
    await page.waitForURL(/pse\.com\.co\/banka/i, { timeout: TIMEOUT_PASO });
  } catch {
    const texto = (await page.locator('body').innerText().catch(() => '')).replace(/\s+/g, ' ').slice(0, 300);
    throw new Error(`PSE no llevó al banco de pruebas (${page.url()}). ${/c[óo]digo/i.test(texto) ? 'PSE pide un código de verificación por correo (paso no automatizado). ' : ''}Página: ${texto}`);
  }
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
    actualizoDatos: false,
    duracionMs: 0,
  };

  const ctx = await browser.newContext({ ignoreHTTPSErrors: true, viewport: { width: 1366, height: 900 } });
  const page = await ctx.newPage();
  page.setDefaultTimeout(TIMEOUT_PASO);
  let paso = 'login en el front';
  try {
    await login(page, datos.identifier, datos.password);

    paso = 'abrir recargas (pop-ups / actualización de datos personales)';
    await abrirRecargas(page, () => { resultado.actualizoDatos = true; });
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
    const prefijo = resultado.actualizoDatos ? 'Datos personales actualizados; ' : '';
    resultado.mensaje = prefijo + (resultado.ok
      ? `Pago aprobado por el banco (aprobación ${banco.aprobacionBanco}); en Vía Rápida: ${resultado.estadoViaRapida || 'sin estado'}`
      : `El banco no aprobó el pago: ${banco.resumenBanco || 'sin detalle'}`);
  } catch (e) {
    resultado.ok = false;
    resultado.pasoFallido = paso;
    resultado.mensaje = `${resultado.actualizoDatos ? 'Datos personales actualizados; ' : ''}Falló en "${paso}": ${(e as Error).message.split('\n')[0]}`;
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
