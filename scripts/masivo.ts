// Lanzador del runner de creación masiva. Traduce flags de línea de comandos
// a variables de entorno (las lee config.ts / src/config/servidores.ts) y
// ejecuta Playwright con playwright.runner.config.ts.
//
// Uso:
//   npm run masivo -- [--servidor vr1|vr2|vr3] [--modo con-vehiculo|sin-vehiculo|enrolamiento]
//                     [--naturales N] [--juridicos N] [--vehiculos N] [--workers N]
//
// Ejemplos:
//   npm run masivo -- --servidor vr1 --modo sin-vehiculo --naturales 10 --juridicos 0
//   npm run masivo -- --servidor vr2 --modo enrolamiento --vehiculos 2
//   npm run masivo -- --servidor vr3 --modo sin-vehiculo --recargar --valor 50000
import { spawn } from 'child_process';
import * as path from 'path';

const MAPA: Record<string, string> = {
  servidor: 'SERVIDOR',
  modo: 'MODO',
  naturales: 'TOTAL_NATURAL',
  juridicos: 'TOTAL_JURIDICO',
  vehiculos: 'VEHICULOS_POR_USUARIO',
  valor: 'RECARGA_VALOR',
  correo: 'CORREO_PROVEEDOR',
};

function ayuda(): never {
  console.log(`Uso: npm run masivo -- [opciones]

  --servidor   vr1 | vr2 | vr3                         (por defecto vr3)
  --modo       con-vehiculo | sin-vehiculo | enrolamiento (por defecto con-vehiculo)
  --naturales  cantidad de personas naturales (CC)
  --juridicos  cantidad de personas jurídicas (NIT)
               (si solo se indica una de las dos, la otra queda en 0)
  --vehiculos  vehículos a enrolar a cada usuario (modo enrolamiento)
  --recargar   recarga saldo (PSE por el front) a cada usuario creado
  --valor      valor de la recarga en pesos (por defecto 30000)
  --correo     mailtm | yopmail (por defecto mailtm). yopmail: si el equipo
               no tiene salida a mail.tm; el código de PSE se escribe a mano
  --workers    peticiones simultáneas (por defecto el de playwright.runner.config.ts)

Valores por defecto: config.ts`);
  process.exit(0);
}

const env: NodeJS.ProcessEnv = { ...process.env };
const extra: string[] = [];
const argv = process.argv.slice(2);
const indicadas = new Set<string>();

for (let i = 0; i < argv.length; i++) {
  const arg = argv[i];
  if (arg === '--help' || arg === '-h') ayuda();
  if (!arg.startsWith('--')) {
    console.error(`Argumento no reconocido: ${arg}`);
    process.exit(1);
  }
  const [clave, valorInline] = arg.slice(2).split('=');
  if (clave === 'recargar') {
    // Flag sin valor (acepta --recargar o --recargar=true/false).
    env.RECARGAR = valorInline === undefined ? 'true' : valorInline;
    continue;
  }
  const valor = valorInline ?? argv[++i];
  if (valor === undefined) {
    console.error(`Falta el valor de --${clave}`);
    process.exit(1);
  }
  if (clave === 'workers') {
    extra.push(`--workers=${valor}`);
  } else if (MAPA[clave]) {
    env[MAPA[clave]] = valor;
    indicadas.add(clave);
  } else {
    console.error(`Opción desconocida: --${clave} (usa --help)`);
    process.exit(1);
  }
}

// Si solo se indica uno de --naturales / --juridicos, el otro vale 0 (en vez
// del valor por defecto de config.ts): "--naturales 3" significa 3 usuarios.
if (indicadas.has('naturales') && !indicadas.has('juridicos')) env.TOTAL_JURIDICO = '0';
if (indicadas.has('juridicos') && !indicadas.has('naturales')) env.TOTAL_NATURAL = '0';

const raiz = path.resolve(__dirname, '..');
const hijo = spawn('npx', ['playwright', 'test', '-c', 'playwright.runner.config.ts', ...extra], {
  cwd: raiz,
  env,
  stdio: 'inherit',
  shell: process.platform === 'win32',
});
hijo.on('exit', (code) => process.exit(code ?? 1));
