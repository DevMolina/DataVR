import { test, expect } from '@playwright/test';
import { validarEmail } from '../../src/validators/email';
import { generarEmailNatural, generarEmailJuridico } from '../../src/generators/userGenerator';
import { CONFIG } from '../../config';

// Los usuarios de prueba usan buzones de mail.tm (CONFIG.CORREO.dominio).
const DOMINIO = CONFIG.CORREO.dominio;

test.describe('validarEmail', () => {
  test('acepta un email con formato válido', () => {
    expect(validarEmail(`juanperez123456@${DOMINIO}`).valido).toBe(true);
  });

  test('rechaza un email sin arroba', () => {
    expect(validarEmail(`juanperez123456-${DOMINIO}`).valido).toBe(false);
  });

  test('rechaza un email sin dominio', () => {
    expect(validarEmail('juanperez123456@euploading').valido).toBe(false);
  });

  test('rechaza un email con espacios', () => {
    expect(validarEmail(`juan perez@${DOMINIO}`).valido).toBe(false);
  });
});

// mail.tm elimina los puntos de la parte local y solo maneja minúsculas y
// números: el buzón que se crea debe coincidir exactamente con el email
// registrado en Vía Rápida para poder leer el código de PSE.
test.describe('emails generados (buzones mail.tm)', () => {
  test('persona natural: dominio mail.tm y parte local sin puntos ni acentos', () => {
    const email = generarEmailNatural('José', "O'Connor Peña");
    expect(email).toMatch(new RegExp(`^[a-z0-9]+@${DOMINIO.replace(/\./g, '\\.')}$`));
    expect(email.startsWith('joseoconnorpena')).toBe(true);
    expect(validarEmail(email).valido).toBe(true);
  });

  test('persona jurídica: dominio mail.tm y parte local sin puntos', () => {
    const email = generarEmailJuridico('Transportes del Valle S.A.S.');
    expect(email).toMatch(new RegExp(`^[a-z0-9]+@${DOMINIO.replace(/\./g, '\\.')}$`));
    expect(validarEmail(email).valido).toBe(true);
  });
});
