// Buzones de correo para pruebas con mail.tm (https://docs.mail.tm): gratis,
// sin registro ni API key, un buzón por usuario creado y lectura por API (sin
// CAPTCHA, a diferencia de yopmail). Se usa para leer el código que PSE envía
// al correo de un pagador nuevo (ver src/recargas/recargaPse.ts).
//
// - El dominio lo asigna mail.tm y puede cambiar: el generador usa
//   CONFIG.CORREO.dominio (síncrono) y prepararBuzon() lo corrige en tiempo
//   de ejecución si mail.tm ya no lo ofrece.
// - mail.tm elimina los puntos de la parte local ("a.b@x" → "ab@x"): las
//   direcciones se generan solo con letras minúsculas y números.
// - Todos los buzones comparten la contraseña CONFIG.CORREO.password, así que
//   con la dirección basta para leerlos después (no se guarda estado).
// - Límite de mail.tm: 10 peticiones/minuto por IP.
import { CONFIG } from '../../config';

const API = 'https://api.mail.tm';

export interface MensajeCorreo {
  id: string;
  de: string;
  asunto: string;
  texto: string;
  recibido: Date;
}

const esperar = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function llamar<T>(ruta: string, opciones: RequestInit = {}, token?: string): Promise<{ status: number; body: T }> {
  for (let intento = 0; ; intento++) {
    // Tope de 15 s: si la red bloquea mail.tm se falla rápido en vez de colgar.
    const r = await fetch(API + ruta, {
      ...opciones,
      signal: AbortSignal.timeout(15_000),
      headers: {
        'Content-Type': 'application/json',
        // ld+json: las colecciones vienen en `hydra:member` (con application/json
        // mail.tm devuelve un arreglo plano).
        Accept: 'application/ld+json',
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
    });
    // 429 = límite de mail.tm (ratelimit-policy: 10 peticiones / 60 s por IP):
    // se espera lo que indique el servidor y se reintenta.
    if (r.status === 429 && intento < 8) {
      const segundos = Number(r.headers.get('retry-after') ?? r.headers.get('ratelimit-reset') ?? '') || 10;
      await esperar(Math.min(segundos, 60) * 1000);
      continue;
    }
    const body = (await r.json().catch(() => ({}))) as T;
    return { status: r.status, body };
  }
}

// Parte local válida para mail.tm: minúsculas y números, sin puntos.
export function normalizarParteLocal(texto: string): string {
  return texto.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]/g, '');
}

export function esDireccionMailTm(email: string): boolean {
  if (CONFIG.CORREO.proveedor !== 'mailtm') return false;
  const dominio = email.split('@')[1]?.toLowerCase();
  return !!dominio && (dominio === CONFIG.CORREO.dominio.toLowerCase() || dominiosVigentes?.includes(dominio) === true);
}

let dominiosVigentes: string[] | null = null;

export async function obtenerDominios(): Promise<string[]> {
  if (dominiosVigentes) return dominiosVigentes;
  const { status, body } = await llamar<{ 'hydra:member'?: { domain: string; isActive: boolean }[] }>('/domains');
  const lista = (body['hydra:member'] ?? []).filter((d) => d.isActive).map((d) => d.domain.toLowerCase());
  if (status !== 200 || lista.length === 0) throw new Error(`mail.tm no devolvió dominios (HTTP ${status})`);
  dominiosVigentes = lista;
  return lista;
}

// Crea (si no existe) el buzón de `email` y devuelve la dirección definitiva:
// la misma, o con el dominio vigente de mail.tm si el configurado ya no existe.
export async function prepararBuzon(email: string): Promise<string> {
  const [local, dominio] = email.toLowerCase().split('@');
  const dominios = await obtenerDominios();
  const direccion = `${normalizarParteLocal(local)}@${dominios.includes(dominio) ? dominio : dominios[0]}`;
  const { status, body } = await llamar<{ detail?: string; violations?: { message: string }[] }>('/accounts', {
    method: 'POST',
    body: JSON.stringify({ address: direccion, password: CONFIG.CORREO.password }),
  });
  // 201 = creado; 422 = ya existe (se valida que la contraseña sirva al leer).
  if (status !== 201 && status !== 422) {
    throw new Error(`mail.tm no creó el buzón ${direccion} (HTTP ${status}): ${body.detail ?? body.violations?.[0]?.message ?? ''}`);
  }
  return direccion;
}

// Tokens por buzón (duran horas): evita gastar el límite de 10 peticiones/min.
const tokens = new Map<string, string>();

async function token(email: string): Promise<string> {
  const clave = email.toLowerCase();
  const enCache = tokens.get(clave);
  if (enCache) return enCache;
  const { status, body } = await llamar<{ token?: string }>('/token', {
    method: 'POST',
    body: JSON.stringify({ address: clave, password: CONFIG.CORREO.password }),
  });
  if (status !== 200 || !body.token) throw new Error(`No se pudo abrir el buzón ${email} en mail.tm (HTTP ${status})`);
  tokens.set(clave, body.token);
  return body.token;
}

// Lista los mensajes con su resumen (`intro`, primeros ~100 caracteres del
// texto). No descarga el cuerpo completo: el código de PSE ya viene en el resumen.
export async function listarMensajes(email: string): Promise<MensajeCorreo[]> {
  const t = await token(email);
  const { status, body } = await llamar<{ 'hydra:member'?: { id: string; from: { address: string }; subject: string; intro: string; createdAt: string }[] }>('/messages', {}, t);
  if (status === 401) tokens.delete(email.toLowerCase());
  return (body['hydra:member'] ?? []).map((m) => ({
    id: m.id,
    de: m.from?.address ?? '',
    asunto: m.subject ?? '',
    texto: (m.intro ?? '').replace(/\s+/g, ' ').trim(),
    recibido: new Date(m.createdAt),
  }));
}

// Cuerpo completo de un mensaje (texto plano, o HTML sin etiquetas).
export async function leerMensaje(email: string, id: string): Promise<string> {
  const { body } = await llamar<{ text?: string; html?: string[] }>(`/messages/${id}`, {}, await token(email));
  return (body.text || (body.html ?? []).join(' ').replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim();
}

// Espera el mensaje más reciente recibido después de `desde` que cumpla
// `filtro`. Sondea cada 8 s (1 petición por sondeo) por el límite de mail.tm.
export async function esperarMensaje(
  email: string,
  opciones: { desde: Date; timeoutMs?: number; filtro?: (m: MensajeCorreo) => boolean }
): Promise<MensajeCorreo> {
  const fin = Date.now() + (opciones.timeoutMs ?? 90_000);
  // Margen por diferencia de reloj entre este equipo y mail.tm.
  const desde = opciones.desde.getTime() - 60_000;
  while (Date.now() < fin) {
    const m = (await listarMensajes(email))
      .filter((x) => x.recibido.getTime() >= desde && (opciones.filtro?.(x) ?? true))
      .sort((a, b) => b.recibido.getTime() - a.recibido.getTime())[0];
    if (m) return m;
    await esperar(8000);
  }
  throw new Error(`No llegó el correo esperado a ${email} en ${Math.round((opciones.timeoutMs ?? 90_000) / 1000)} s`);
}

// Extrae un código numérico (4-8 dígitos) de un correo. Se quitan antes las
// URLs (las imágenes del correo de PSE llevan números en el nombre). Ejemplo
// real de PSE: "¡Hola, NOMBRE! [img] [img] 6509 [img] ..." (el texto "código"
// va dentro de las imágenes).
export function extraerCodigo(texto: string): string | null {
  const limpio = texto.replace(/\[[^\]]*\]/g, ' ').replace(/https?:\/\/\S+/g, ' ');
  return limpio.match(/c[óo]digo[^0-9]{0,120}?\b(\d{4,8})\b/i)?.[1] ?? limpio.match(/\b(\d{4,8})\b/)?.[1] ?? null;
}
