# Creación Masiva de Usuarios — Playwright

Proyecto con tres partes independientes:

- **`runner/`** — herramienta de creación masiva de usuarios (con vehículo en el alta, sin vehículo, o con enrolamiento automático de vehículos después del alta — ver [Modos de creación](#modos-de-creación)) (`POST /settings-users/api/v1/usersCl`; personas naturales y jurídicas colombianas, con dígito de verificación DIAN). No es una suite de validación: es un runner que consume el endpoint para poblar datos. Su comportamiento es estable y no cambia al agregar casos de prueba nuevos.
- **`tests/`** — casos de prueba reales del endpoint (formato, límites, positivos y negativos) que evalúan cómo responde el API ante distintos escenarios. Ver [Casos de prueba del endpoint](#casos-de-prueba-del-endpoint).
- **`scripts/agregar-vehiculo.ts`** — agrega vehículos adicionales a un usuario **ya creado** (login + `POST vehicles-manager/api/v1/vehiclesCl/add`), un flujo distinto al de creación. Ver [Agregar vehículos a un usuario existente](#agregar-vehículos-a-un-usuario-existente).

---

## Requisitos previos

| Herramienta | Versión mínima |
|-------------|---------------|
| Node.js     | 18.x          |
| npm         | 9.x           |

---

## Instalación

```bash
npm install
```

No hace falta `npx playwright install`: el navegador configurado es el **Microsoft Edge** instalado en el equipo (`channel: 'msedge'` en `playwright.use.shared.ts` y en `scripts/recargar.ts`).

---

## Configuración

### 1. URL base del API (y demás parámetros por servidor)

Este proyecto corre contra tres servidores (Vía Rápida 1/2/3), cada uno con su propia URL, credenciales Oracle y rango de letra de placa — ver [Múltiples servidores (Vía Rápida)](#múltiples-servidores-vía-rápida) para el detalle completo. La URL base ya no se edita directamente: cascada desde la variable de entorno `SERVIDOR` a través de `src/config/servidores.ts`.

### 2. Cantidad de usuarios y modo

Valores por defecto en `config.ts` (todos se pueden sobreescribir por corrida con `npm run masivo -- ...`, ver [Modos de creación](#modos-de-creación)):

```typescript
MODO: 'con-vehiculo',  // con-vehiculo | sin-vehiculo | enrolamiento   (env MODO)
TOTAL_NATURAL: 5,      // Personas naturales (CC)                       (env TOTAL_NATURAL)
TOTAL_JURIDICO: 5,     // Personas jurídicas (NIT)                       (env TOTAL_JURIDICO)
VEHICULOS_POR_USUARIO: 1, // Vehículos a enrolar a cada usuario (modo enrolamiento) (env VEHICULOS_POR_USUARIO)
```

### 3. EPCs

Los EPCs ya **no** se mantienen a mano en un archivo: se toman en vivo de Oracle (`src/db/oracle.ts` → `obtenerEpcsDisponibles`), con esta consulta:

```sql
SELECT ttei.EPC_MINISTERIO
  FROM OFFICEVR.TB_TAG_EPC_INVENTARIO ttei
  LEFT JOIN OFFICEVR.TB_DEVICE td ON ttei.EPC_MINISTERIO = td.DEVICE_EPC
 WHERE ttei.tid NOT IN (SELECT t.EQUIPMENTOBUID FROM officevr.tag t)
 ORDER BY ttei.EPC_MINISTERIO DESC
```

**EPC y TID no son lo mismo:** son dos identificadores distintos del mismo tag físico, y la relación entre ambos está en el inventario (`TB_TAG_EPC_INVENTARIO`: `EPC_MINISTERIO` ↔ `TID`). `TAG.EQUIPMENTOBUID` guarda el **TID** del tag ya asignado, no el EPC. Por eso la consulta compara TID con TID (`ttei.tid` contra `EQUIPMENTOBUID`) y devuelve el `EPC_MINISTERIO` de los tags del inventario que todavía no están en `TAG`. El EPC nunca se compara directamente con `EQUIPMENTOBUID`.

En modo `con-vehiculo`, si hay menos EPCs disponibles que usuarios se reutilizan en ciclo; si Oracle no devuelve ninguno, el campo `epc` se envía como cadena vacía. En modo `enrolamiento` no se reutilizan: cada vehículo recibe un EPC distinto.

Como esta consulta es asíncrona y las suites arman su lista de tests de forma síncrona al cargar el módulo (ver `### 7`), el valor se cachea en disco (`.cache/epcs.json`, en `.gitignore`) por un paso previo antes de que los specs lo lean:

- `runner/` la refresca vía `globalSetup` (`runner/globalSetup.ts`) — corre siempre antes de `npm run test:masivo`.
- `tests/casos-positivos/` la refresca vía el proyecto `epc-setup` de Playwright (`tests/_setup/epc.setup.ts`), del que depende (ver `playwright.config.ts` → `projects`). `tests/casos-negativos/` y `tests/validaciones/` no usan EPCs y no disparan este paso.

Para revisar cuántos EPCs hay disponibles sin correr una suite completa: `npm run verificar-epcs`.

### 4. Otros parámetros (`config.ts`)

| Parámetro       | Descripción                                  | Valor por defecto |
|-----------------|----------------------------------------------|-------------------|
| `ADVISOR_ID`    | ID del asesor asignado a cada usuario        | `1049625159`      |
| `PASSWORD`      | Contraseña para todos los usuarios creados   | `Thoma$2025`      |
| `FISCAL_RESPONS`| Responsabilidad fiscal (código interno)      | `2`               |
| `VEHICULOS_POR_USUARIO` | Vehículos a enrolar a cada usuario creado (modo `enrolamiento`). Total de la corrida = usuarios × N | `1` |
| `ENROLAMIENTO_REINTENTOS_CUENTA` | Reintentos para encontrar la cuenta en `TB_ACCOUNT` tras el alta | `5` |
| `ENROLAMIENTO_ESPERA_CUENTA_MS` | Espera entre reintentos | `2000` |

### 5. Formato de placa, como expresión regular (`config.ts`)

```typescript
FORMATOS_PLACA: [
  /^[A-Z]{3}[0-9]{3}$/,   // 3 letras + 3 números, ej. ABC123
  /^[A-Z][0-9]{5}$/,      // 1 letra + 5 números, ej. A12345
],
```

En cada placa se elige al azar uno de los regex de la lista y se genera un string aleatorio que lo cumple (usando [`randexp`](https://www.npmjs.com/package/randexp)). Para forzar un único formato, dejar un solo elemento en el arreglo. Se pueden agregar otros formatos (ej. `/^[A-Z]{2}[0-9]{4}$/`) siempre que el regex describa la placa completa.

### 6. Rango de letra inicial de la placa

```typescript
RANGO_LETRA_INICIAL_PLACA: { desde: 'A', hasta: 'D' },  // null = cualquier letra A-Z
```

Todas las placas generadas empezarán por una letra dentro de ese rango (inclusive), sin importar cuál de los `FORMATOS_PLACA` se haya elegido. Para fijar una sola letra, usar `desde` igual a `hasta`, ej. `{ desde: 'B', hasta: 'B' }`. Si el rango es incompatible con todos los formatos configurados (ej. un formato que no admite letra en la primera posición), se lanza un error claro en vez de colgarse.

Este valor en `config.ts` **cascada automáticamente desde el servidor activo** (`SERVIDOR`, ver la sección siguiente) — cada Vía Rápida tiene su propio rango asignado para que las placas generadas en un servidor nunca choquen con las de otro. Para forzar un rango distinto al de la tabla de servidores, sobreescribe `CONFIG.RANGO_LETRA_INICIAL_PLACA` directamente en `config.ts`.

### 7. Validación contra Oracle antes de enviar la petición

Antes de cada creación se valida, contra la base de datos, que los datos generados no colisionen con registros ya existentes:

- **Placa**: se consulta la tabla `TAG` (campo `VEHICLELICENCEPLATENUMBER`); si la placa generada ya existe, se descarta y se genera una nueva (respetando formato y rango de letra configurados) hasta encontrar una libre. Verificación manual: `npm run verificar-placa -- ABC123`.
- **Identificador y email**: se consulta la tabla `CONTACTS` (campos `USER_ID` y `EMAIL`); si el número de identificación / NIT+DV o el correo generados ya existen, se regenera solo el campo afectado (identificador o email, no todo el registro) hasta obtener valores libres. Verificación manual: `npm run verificar-contacto -- --id 1234567890` o `npm run verificar-contacto -- --email nombre123456@euploading.com`.

Oracle también es la fuente de los EPCs disponibles (ver `### 3`), aunque esa consulta no es de unicidad sino de disponibilidad.

Adicionalmente, antes de enviar cualquier petición se valida el **formato** del identificador (dígitos, no inicia en 0, dígito de verificación DIAN correcto para NIT) y del email (`src/validators/`). Esto es una verificación defensiva: el generador ya produce datos con formato correcto, pero la validación explícita detecta regresiones sin depender de la respuesta del API.

Las credenciales Oracle son **una por servidor** (ver [Múltiples servidores (Vía Rápida)](#múltiples-servidores-vía-rápida)): copiar `.env.vr1.example` → `.env.vr1`, `.env.vr2.example` → `.env.vr2` y `.env.vr3.example` → `.env.vr3`, y completar cada uno con las credenciales de su servidor:

```
ORACLE_USER=usuario
ORACLE_PASSWORD=clave
ORACLE_CONNECT_STRING=host:puerto/service_name
```

> `.env.vr1`, `.env.vr2` y `.env.vr3` están en `.gitignore` — nunca se deben commitear con credenciales reales.

### 8. Paralelismo

Editar `playwright.config.ts` (casos de prueba) y/o `playwright.runner.config.ts` (runner de creación masiva):

```typescript
workers: 3,  // número de peticiones simultáneas al API
```

> Aumentar `workers` reduce el tiempo total de ejecución. Se recomienda no superar 5 en ambientes de prueba para no saturar el servidor.

---

## Múltiples servidores (Vía Rápida)

El proyecto corre contra tres servidores, cada uno con su propia URL, credenciales Oracle y rango de letra de placa (para que las placas generadas en un servidor no choquen con las de otro):

| Servidor      | `SERVIDOR` | URL base                     | Rango de placa | Credenciales      |
|---------------|------------|-------------------------------|-----------------|--------------------|
| Vía Rápida 1  | `vr1`      | `https://192.168.80.32:8760`  | A – F            | `.env.vr1`         |
| Vía Rápida 2  | `vr2`      | `https://192.168.110.3:8760`  | G – L            | `.env.vr2`         |
| Vía Rápida 3  | `vr3`      | `https://tstviarapida.co:8760`| M – Z            | `.env.vr3`         |

Toda esta tabla vive en un solo lugar, `src/config/servidores.ts` — **no se edita nada más** al cambiar de servidor. `playwright.use.shared.ts` (URL base), `config.ts` (rango de placa) y `src/db/oracle.ts` (qué `.env` cargar) leen de ahí automáticamente según la variable de entorno `SERVIDOR`.

### Cómo elegir el servidor

Lo más simple es `npm run masivo -- --servidor vr1` (runner masivo). Además, `test` y `test:masivo` tienen variantes `:vr1` / `:vr2` / `:vr3` que fijan `SERVIDOR` por vos (vía [`cross-env`](https://www.npmjs.com/package/cross-env), funciona igual en PowerShell, bash o CI):

```bash
npm run test:masivo:vr1       # runner de creación masiva contra Vía Rápida 1
npm run test:masivo:vr2       # contra Vía Rápida 2
npm run test:masivo:vr3       # contra Vía Rápida 3

npm run test:vr1              # todos los casos de prueba (tests/) contra Vía Rápida 1
npx cross-env SERVIDOR=vr2 npm run test:negativos   # solo casos-negativos contra Vía Rápida 2
npx cross-env SERVIDOR=vr3 npm run test:positivos   # solo casos-positivos contra Vía Rápida 3
```

Si corrés un script **sin** sufijo (`npm test`, `npm run test:masivo`, etc.), se usa Vía Rápida 3 por defecto — es el servidor que ya estaba hardcodeado antes de esta mejora, así que nada de lo que ya tenías configurado cambia si no usás los sufijos nuevos.

Para forzar el servidor manualmente en un comando que no tiene variante (ej. los scripts de diagnóstico `verificar-placa`/`verificar-contacto`/`verificar-epcs`, que también leen `SERVIDOR` porque importan de `src/db/oracle.ts`):

```powershell
# PowerShell
$env:SERVIDOR = 'vr1'; npm run verificar-epcs
```

```bash
# bash/CI
SERVIDOR=vr1 npm run verificar-epcs
```

Al arrancar cualquier comando se imprime una línea `[SERVIDOR] ...` confirmando contra cuál servidor y con qué rango de placa se va a correr — conviene revisarla antes de lanzar una corrida masiva, para no terminar generando datos en el servidor equivocado.

### Agregar un cuarto servidor

Agregar una entrada nueva a `SERVIDORES` en `src/config/servidores.ts` (id, nombre, `baseURL`, `envFile`, `rangoLetraInicialPlaca`), crear su `.env.vr4.example` (siguiendo el patrón de los existentes) y, si querés un atajo npm, duplicar las líneas `:vr1` de `package.json` reemplazando `vr1` por el nuevo id. No hace falta tocar `playwright.use.shared.ts`, `config.ts` ni `src/db/oracle.ts` — todos leen de la tabla central.

---

## Modos de creación

El runner masivo (`runner/crear-usuarios.spec.ts`) trabaja en uno de tres modos:

| Modo | Qué hace | Vehículos |
|------|----------|-----------|
| `con-vehiculo` (defecto) | `POST usersCl` con `plate`/`category`/`epc` en el body (comportamiento histórico). | 1 por usuario, en el alta |
| `sin-vehiculo` | `POST usersCl` **omitiendo** `plate`, `category` y `epc`. Solo crea el usuario. | 0 |
| `enrolamiento` | Crea el usuario sin vehículo y, si el alta fue aceptada, espera a que aparezca su cuenta en `TB_ACCOUNT`, hace login como él y enrola N vehículos con `POST vehicles-manager/api/v1/vehiclesCl/add` (mismo flujo que `agregar-vehiculo`). | `VEHICULOS_POR_USUARIO` por usuario, cada uno con EPC propio |

La forma más simple de elegir modo, servidor y cantidades es el lanzador:

```bash
npm run masivo -- --help
npm run masivo -- --servidor vr1 --modo sin-vehiculo --naturales 10 --juridicos 0
npm run masivo -- --servidor vr2 --modo enrolamiento --naturales 5 --juridicos 5 --vehiculos 2
npm run masivo -- --servidor vr3 --modo con-vehiculo --workers 2
```

**Siempre se crean usuarios nuevos:** en los tres modos, antes de cada alta se consulta `CONTACTS` (`USER_ID` y `EMAIL`). Si el documento o el email ya están registrados, se genera otro y se vuelve a consultar hasta que esté libre. El reporte muestra, por usuario, el resultado de esa verificación y si hubo que regenerar algún dato.

**Siempre se envían placas nuevas:** antes de enviar cualquier vehículo se consulta `TAG.VEHICLELICENCEPLATENUMBER`. Si la placa ya existe, o ya se usó en esta corrida, se genera otra (respetando `FORMATOS_PLACA` y el rango de letra del servidor) y se vuelve a consultar.

- `con-vehiculo`: la placa se verifica antes del alta en `usersCl`.
- `enrolamiento`: las `VEHICULOS_POR_USUARIO` placas se reservan y verifican **antes del alta del usuario**. Si no se consiguen placas libres, el usuario no se crea. Justo antes de cada `vehiclesCl/add` se vuelve a confirmar en `TAG` que la placa sigue libre.

Cada vehículo del reporte trae la columna "Verificación TAG" con la placa final y las que se descartaron, con el motivo.

Resultado por usuario:

- **Exitoso**: usuario creado y todos sus vehículos (si aplica) enrolados.
- **Parcial**: usuario creado, pero algún vehículo falló (HTTP 204 en `con-vehiculo`, o enrolamiento fallido / cuenta no encontrada / login fallido en `enrolamiento`). No hace fallar el test.
- **Fallido**: el alta del usuario fue rechazada o hubo un error antes de enviarla. Hace fallar el test.

En modo `enrolamiento` cada vehículo necesita un EPC libre distinto: si se piden más vehículos que EPCs disponibles, al inicio se imprime una advertencia y los sobrantes quedan como fallidos.

## Ejecución

```bash
# Casos de prueba del endpoint (tests/): validaciones unitarias + límite + negativos
npm test

# Solo una de las tres suites de tests/
npm run test:validaciones
npm run test:positivos
npm run test:negativos

# Runner de creación masiva de datos de prueba (runner/) — acción explícita y separada
npm run masivo -- --servidor vr1 --modo enrolamiento
npm run test:masivo          # equivalente con los valores por defecto de config.ts

# Ver el reporte HTML de la última corrida
npm run report            # de npm test (tests/)
npm run report:masivo     # de npm run test:masivo (runner/)
```

Todos los comandos de arriba corren contra Vía Rápida 3 por defecto. Para apuntar a otro servidor, usar el sufijo `:vr1`/`:vr2`/`:vr3` (ej. `npm run test:masivo:vr1`) — ver [Múltiples servidores (Vía Rápida)](#múltiples-servidores-vía-rápida).

`npm run test:masivo` requiere el `.env.vr*` del servidor elegido, con credenciales Oracle (los casos de `tests/` usan Oracle solo en `casos-positivos/`, ya que `casos-negativos/` y `validaciones/` no tocan la base de datos).

---

## Reporte

El servicio de registro de usuarios responde con uno de estos códigos HTTP:

| HTTP | Significado                                      | ¿Hace fallar el test? |
|------|---------------------------------------------------|------------------------|
| 200  | Registro y enrolamiento exitosos                  | No                     |
| 204  | Registro exitoso, pero el enrolamiento falló       | No (resultado parcial) |
| 205  | Falló la creación del usuario                      | Sí                     |

El reporte HTML se genera automáticamente en `playwright-report/`. Cada usuario creado aparece como un test individual con:

- **Estado**: verde (exitoso, incluye HTTP 204) o rojo (fallido, HTTP 205 u otro código)
- **Anotación "Resultado"**: visible junto al título en el listado y en el detalle — `✅ Exitoso`, `⚠️ Parcial (enrolamiento fallido)` o `❌ Fallido (HTTP xxx)`. Nota: el título del test es fijo (nombre/documento) porque Playwright lo necesita para listar los tests antes de ejecutarlos; el resultado se muestra como anotación junto a él, no reemplazándolo.
- **Adjunto Request**: JSON completo enviado al API
- **Adjunto Response**: JSON de respuesta con el código HTTP

Para abrir el reporte manualmente:

```bash
npm run report
```

### Reportes de la corrida masiva

Al finalizar, `reporters/resumen-reporter.ts` junta los resultados de todos los `workers` y escribe una carpeta nueva por corrida, `reports/registros_<servidor>_<fecha>_<hora>/` (`reports/` está en `.gitignore`). Lo generan los módulos de `src/reportes/`:

| Archivo | Contenido |
|---------|-----------|
| `reporte.html` | Un solo archivo, sin dependencias: servidor, modo, duración, totales, filtros por estado, búsqueda (documento, nombre, email, placa, EPC) y, al hacer clic en un usuario, sus vehículos y el request/response de cada llamada. |
| `resumen.md` | Totales, tabla de usuarios, vehículos agrupados por usuario y una sección de errores y advertencias. |
| `usuarios.csv` | Una fila por usuario. Separador `;` y UTF-8 con BOM, para abrirlo directo en Excel. |
| `vehiculos.csv` | Una fila por vehículo (no se genera en modo `sin-vehiculo`). |

Los usuarios que fallan por un error (Oracle, validación de formato, etc.) también aparecen en el reporte, con el mensaje del error.

---

## Validación de datos (`src/validators/`)

Módulo separado de los generadores (`src/generators/`) y de las consultas a BD (`src/db/`), pensado para poder probarse de forma unitaria sin depender del API ni de Oracle:

- `src/validators/identificador.ts`: valida el **formato** de cédulas (CC) y de NIT+DV (recalcula el dígito de verificación DIAN y lo compara).
- `src/validators/email.ts`: valida el **formato** de un correo electrónico.

Estas validaciones de formato son independientes de las de unicidad contra BD (`identificadorExiste` / `emailExiste` / `placaExiste` en `src/db/oracle.ts`): las primeras determinan si el dato *tiene forma válida*, las segundas si *ya existe* en `CONTACTS` o `TAG`.

Los casos de prueba de estas validaciones viven en `tests/validaciones/` (tests unitarios, sin `request` fixture ni conexión a Oracle).

---

## Casos de prueba del endpoint

`tests/casos-negativos/campos-invalidos.spec.ts` envía, por cada campo relevante del body, una variante inválida (ausente, vacía, formato incorrecto, fuera de rango o inconsistente con otro campo — ver `src/testing/mutaciones.ts` → `CASOS_NEGATIVOS`) y compara el HTTP real contra una **línea base medida**, no contra un contrato ideal.

### Por qué "línea base" y no "HTTP esperado de validación"

Al medir el comportamiento real del ambiente de pruebas se encontró que el API **casi no valida el body**:

| Patrón observado | Proporción | Ejemplo |
|---|---|---|
| 400 (validación real) | 2/92 | `locationId` con letras |
| 500 (el servidor cae — bug) | 16/92 | `documentType`, `email`, `firstName`, `identifier`, `personType` ausentes/vacíos en ciertas combinaciones |
| 451 (código no estándar, solo en NIT) | 3/92 | `identifier` ausente/inválido/DV incorrecto |
| 204 (se crea igual, "enrolamiento fallido") | ~65/92 | la mayoría: `address`, `country`, `password`, `phone`, `category` fuera de rango, etc. |
| 200 (éxito total, sin validar nada) | 6/92 | `plate`, `category` y `epc` ausentes |

Como no hay un contrato de validación real que afirmar, cada caso en `CASOS_NEGATIVOS` trae su propio `httpEsperado` (el valor medido) y, cuando ese valor es un 500, `bugConocido: true`. La suite compara contra esa línea base: un test en rojo significa que el comportamiento **cambió** respecto a lo medido (regresión de contrato a revisar), no que el API esté validando mal — eso ya se sabe y queda documentado, no oculto.

Si el equipo del API corrige la validación de un campo, actualiza el `httpEsperado` correspondiente en `src/testing/mutaciones.ts` para que la suite refleje el nuevo comportamiento esperado.

`tests/casos-positivos/campos-limite.spec.ts` complementa con valores límite/equivalencia que sí deben ser aceptados (`category` en 1 y 7, `optionalPhone` con un valor real en vez de `null`) — reutiliza los mismos helpers de unicidad contra Oracle que el runner (`src/testing/registroHelpers.ts`), porque estos casos sí crean registros reales.

### Reporte

Además del reporte HTML estándar de Playwright, `reporters/resumen-reporter.ts` genera `reports/casos-validacion_<fecha>.md`: una tabla con cada campo/caso, el HTTP de línea base, el HTTP real, si es un bug conocido y si coincidió con la línea base.

### Extender la cobertura

Para agregar un caso nuevo: añadir una entrada a `CASOS_NEGATIVOS` (o `CASOS_POSITIVOS_LIMITE`) en `src/testing/mutaciones.ts` con su `httpEsperado` — se recomienda correr `npm run test:negativos` una vez para medir el comportamiento real del campo antes de fijar ese valor, en vez de asumirlo.

---

## Recargas de saldo (PSE por el front)

No hay API directa para recargar: `src/recargas/recargaPse.ts` automatiza el **portal de clientes** con Playwright usando el flujo de pruebas PSE/ePayco:

1. Login en el front (`frontURL` del servidor en `src/config/servidores.ts`) con el usuario y `CONFIG.PASSWORD`. El reCAPTCHA está deshabilitado en el backend de pruebas, pero el front deja deshabilitado el botón "Ingresa ahora": se habilita quitándole el atributo `disabled`.
2. Cierre de los pop-ups que salen tras el login (política de datos personales y publicidad SOAT).
3. **Recarga en línea**. Si el usuario es nuevo (sin dirección ni municipio), el front abre primero el formulario **Actualización de datos personales**: se llena con Colombia, un departamento y un municipio al azar y una dirección DIAN (ej. `CL 10 20 30`), se envía (`PUT settings-users/api/v1/usersCl/{id}`) y se recarga el dashboard. El formulario se alimenta de `ubication-manager/api/v1/countries`, `Departments/list`, `municipalities`, `settings-users/api/v1/nomenclatureDian` y `fiscalRespons`. Ojo: `locationId` es el `code` interno de `/municipalities` (79 = MEDELLÍN), **no** el código DANE.
4. Valor (si está en el combo, $30.000/$80.000/$100.000/$150.000, se elige de la lista; si no, se usa "Otro Valor") → cuenta → botón **PSE** → Aceptar.
5. Banco **BANKA** → `POST :8081/transaction/getTransactionPayment`. **La cuenta debe tener al menos un vehículo/TAG**: si no, el backend responde 500 sin mensaje (verificado en vr3).
6. **Pagador nuevo en PSE** (`registro.desarrollo.pse.com.co/PSENF`): se aceptan tratamiento de datos y términos, y PSE envía un **código de 4 dígitos al correo del usuario** (asunto "Código de verificación PSE"). El código se lee automáticamente del buzón **mail.tm** del usuario (ver [Correos de prueba](#correos-de-prueba-mailtm)) y se pulsa **Pagar con PSE**. Si el correo no es de mail.tm, hay que correr con `--headed` y escribir el código a mano (espera máx. 5 min).
7. PSE desarrollo → login del banco de pruebas (`123456` / `1`) → cuenta de ahorros `****3892` → **Pagar**.
8. **Regresar al Comercio** (obligatorio: sin este paso la recarga se queda en "Pendiente") → se lee el detalle: CUS, estado, código de autorización y `TicketOfficeID`.

En pruebas el banco aprueba de inmediato, pero en Vía Rápida la recarga queda **Pendiente** hasta que el job de conciliación la aprueba (medido: menos de 5 minutos). El reporte distingue la aprobación del banco del estado en Vía Rápida al volver al comercio.

Los datos del banco de pruebas están en `config.ts` → `RECARGA_PSE`. Por ahora solo `vr3` tiene `frontURL`; para `vr1`/`vr2` hay que completarla en `src/config/servidores.ts`.

### Correos de prueba (mail.tm)

Los usuarios de prueba se crean con correo de **[mail.tm](https://docs.mail.tm)** para poder leer por API los correos que reciben (código de PSE, bienvenida, actualización de datos), sin CAPTCHA (yopmail lo exige para leer el buzón de forma automática). Es gratis y no requiere registro ni API key. Código: `src/correo/mailTm.ts`.

- El generador crea direcciones `nombreapellido123456@<dominio>` (solo minúsculas y números: mail.tm elimina los puntos). El dominio es `CONFIG.CORREO.dominio` (hoy `euploading.com`; ver `https://api.mail.tm/domains`). Si mail.tm lo cambia, el runner usa el vigente y lo avisa en consola.
- El runner crea el buzón de cada usuario (`POST /accounts`) justo antes del alta. Todos comparten la contraseña `CONFIG.CORREO.password`, así que basta la dirección para leerlo después. Si mail.tm falla, el alta sigue (solo la recarga de un pagador nuevo necesita el buzón).
- Límite de mail.tm: **10 peticiones por minuto por IP**. El cliente reutiliza tokens, sondea cada 8 s y espera ante un HTTP 429; en corridas grandes la creación de buzones puede ir más lenta.
- Para ver el buzón a mano: abrir https://mail.tm, "Login" con la dirección y `CONFIG.CORREO.password`.
- **Equipo sin salida a mail.tm** (red corporativa): usar `--correo yopmail` (o `CORREO_PROVEEDOR=yopmail`). Los correos quedan `@yopmail.com`, no se crean buzones por API y el código de PSE se escribe a mano: crear con `npm run masivo -- ... --correo yopmail` (sin `--recargar`) y recargar cada usuario con `npm run recargar -- --user <cédula> --correo yopmail --headed`, leyendo el código en yopmail.com.

### Uso

```bash
# Dentro de la creación masiva: recarga la cuenta de cada usuario creado
# (con vehículo: una cuenta sin vehículo no se puede recargar)
npm run masivo -- --servidor vr3 --modo enrolamiento --naturales 3 --vehiculos 1 --recargar --valor 50000

# Comando aparte, para usuarios ya creados (no requiere Oracle)
npm run recargar -- --user 1049625159 --cuenta 24829 --valor 30000
npm run recargar -- --desde reports/registros_vr3_<fecha>/usuarios.csv --paralelo 2
npm run recargar -- --user 1049625159 --headed     # ver el navegador / escribir a mano el código de PSE
```

- Una recarga por cuenta. Si no se indica `--cuenta`, se usa la cuenta del usuario (en el runner, la de `TB_ACCOUNT`) o la primera del combo.
- En el runner, una recarga fallida deja al usuario como **Parcial** (el usuario sí se creó). Sus datos aparecen en el HTML, en una sección del Markdown y en columnas de `usuarios.csv`.
- `npm run recargar` escribe `reports/recargas_<servidor>_<fecha>/` (`resumen.md` + `recargas.csv`). Si un paso falla, guarda un screenshot en `reports/capturas/` e indica en qué paso se detuvo.

## Agregar vehículos a un usuario existente

`scripts/agregar-vehiculo.ts` es un flujo **distinto** al de creación masiva: en vez de crear un usuario nuevo, le agrega uno o más vehículos a un usuario que **ya existe** (creado por `runner/`, o por cualquier otro medio). Portado desde [`RunnerEnrolamiento`](https://github.com/DevMolina/RunnerEnrolamiento) y adaptado a este repo (usa el `APIRequestContext` de Playwright en vez de axios, para reutilizar el `baseURL`/headers cascadeados por servidor — ver [Múltiples servidores](#múltiples-servidores-vía-rápida) — en vez de tener su propia URL fija).

### Qué hace, paso a paso

1. Resuelve la **cuenta** (`ACCOUNT_ID`) del usuario contra Oracle: `TB_ACCOUNT.USER_CODE = <identificador>`. Si el usuario tiene más de una cuenta, toma la más antigua (`ACCOUNT_OPENNING_DATE` ascendente).
2. Hace **login** como ese usuario (`POST settings-users/api/v1/users/login`) con su identificador y la contraseña fija de prueba (`CONFIG.PASSWORD`, la misma que usa `runner/` al crearlo). El token se extrae del **header** `authorization` de la respuesta (no del body) y se usa **tal cual** — el sistema real lo entrega como `"Bearer  eyJ..."` (con doble espacio) y al llamar al enrolamiento se antepone otro `"Bearer "`, reproduciendo el formato exacto `"Bearer Bearer  eyJ..."` que espera el backend. No es un bug de este script: es el comportamiento validado contra el sistema real, y no se debe "corregir".
3. Por cada vehículo pedido: genera una placa única reutilizando `CONFIG.FORMATOS_PLACA`/`RANGO_LETRA_INICIAL_PLACA` (los mismos parámetros que usa `runner/`) y verificando contra `TAG` en Oracle; toma un EPC disponible (`obtenerEpcsDisponibles`, la misma consulta que ya usa el resto del proyecto) sin repetir EPC dentro de la misma corrida; asigna una categoría aleatoria entre 1 y 7.
4. Llama a `POST vehicles-manager/api/v1/vehiclesCl/add` con `{ plate, category, account, epc }` para cada vehículo.

Toda esta lógica vive separada del resto en `src/enrolamiento/` (`apiClient.ts` para login/enrolamiento, `agregarVehiculo.ts` para la orquestación) — no se mezcla con `src/generators/` ni `src/testing/`, que son del flujo de creación masiva.

### Uso

```bash
npm run agregar-vehiculo -- --user 1049625159              # 1 vehículo, contra el servidor por defecto (vr3)
npm run agregar-vehiculo -- --user 1049625159 --count 3     # 3 vehículos en la misma corrida
npx cross-env SERVIDOR=vr1 npm run agregar-vehiculo -- --user 1049625159   # fija el servidor
```

Requiere el `.env.vrN` del servidor activo con credenciales Oracle (se usa para resolver la cuenta, validar unicidad de placa y traer EPCs — ver [Múltiples servidores](#múltiples-servidores-vía-rápida)).

Genera `reports/enrolamiento-vehiculos_<fecha>_<hora>.md` con el detalle de cada intento (placa, EPC, categoría, cuenta, HTTP, resultado). Termina con código de salida distinto de cero si algún vehículo falló, para que sea fácil detectarlo en CI/scripts.

---

## Datos generados

| Campo        | Persona Natural (CC)              | Persona Jurídica (NIT)               |
|--------------|-----------------------------------|--------------------------------------|
| `identifier` | 10 dígitos, no inicia en 0        | 9 dígitos + dígito verificación DIAN |
| `firstName`  | Nombre de pila                    | Razón social de la empresa           |
| `lastName`   | Apellido                          | *(vacío)*                            |
| `email`      | nombreapellido123456@euploading.com (mail.tm) | razonsocial123456@euploading.com (mail.tm) |
| `phone`      | Móvil colombiano (inicia en 3)    | Móvil colombiano (inicia en 3)       |
| `department` | Código DIAN (ej. `05`)            | Código DIAN (ej. `05`)               |
| `locationId` | Código DANE municipio (ej. `05001`) | Código DANE municipio              |
| `plate`      | Formato ABC123                    | Formato ABC123                       |
| `category`   | Entero aleatorio entre 1 y 7      | Entero aleatorio entre 1 y 7         |

---

## Estructura del proyecto

```
├── config.ts                    # Parámetros configurables del runner de creación masiva
├── playwright.config.ts         # Config de tests/ (projects: epc-setup, validaciones, casos-negativos, casos-positivos)
├── playwright.runner.config.ts  # Config de runner/ (creación masiva) + globalSetup de EPCs
├── playwright.use.shared.ts     # baseURL/headers compartidos por ambos configs
├── scripts/
│   ├── verificar-placa.ts      # Diagnóstico manual: placa en TAG
│   ├── verificar-contacto.ts   # Diagnóstico manual: identificador/email en CONTACTS
│   ├── verificar-epcs.ts       # Diagnóstico manual: EPCs disponibles en Oracle
│   ├── agregar-vehiculo.ts     # CLI: agrega vehículos a un usuario ya creado (npm run agregar-vehiculo)
│   ├── masivo.ts               # Lanzador del runner masivo con flags (npm run masivo)
│   └── recargar.ts             # CLI: recargas PSE a usuarios ya creados (npm run recargar)
├── reporters/
│   └── resumen-reporter.ts     # Junta resultados de los workers y escribe los reportes
├── src/
│   ├── config/
│   │   └── servidores.ts       # Tabla única: URL/rango placa/.env por servidor (SERVIDOR)
│   ├── utils/
│   │   └── dian.ts             # Algoritmo dígito de verificación DIAN
│   ├── data/
│   │   └── locations.ts        # Catálogo departamentos/municipios Colombia
│   ├── db/
│   │   └── oracle.ts           # Unicidad (TAG, CONTACTS) + cuenta (TB_ACCOUNT) + EPCs, todo contra Oracle
│   ├── validators/
│   │   ├── identificador.ts    # Validación de FORMATO: cédula, NIT+DV
│   │   └── email.ts            # Validación de FORMATO: email
│   ├── testing/
│   │   ├── httpCodes.ts        # Constantes/labels de códigos HTTP del endpoint
│   │   ├── registroHelpers.ts  # Unicidad Oracle + validación de formato (runner y casos-positivos)
│   │   ├── mutaciones.ts       # Catálogo de casos negativos/positivos con su línea base HTTP
│   │   └── epcCache.ts         # Caché en disco de EPCs (puente entre Oracle async y carga síncrona de specs)
│   ├── enrolamiento/
│   │   ├── apiClient.ts        # Login + POST vehicles-manager/add
│   │   └── agregarVehiculo.ts  # Cuenta → login → placa/EPC → enrolar (runner modo enrolamiento y CLI)
│   ├── reportes/               # Reportes de la corrida masiva: HTML, Markdown y CSV
│   ├── recargas/
│   │   ├── recargaPse.ts       # Recarga por el front: login → PSE → BANKA → detalle
│   │   └── reporte.ts          # Reporte de npm run recargar + lectura de usuarios.csv
│   └── generators/
│       └── userGenerator.ts    # Generación de personas y vehículos
├── runner/
│   ├── crear-usuarios.spec.ts  # Herramienta de creación masiva (npm run test:masivo)
│   └── globalSetup.ts          # Refresca la caché de EPCs antes de correr el runner
└── tests/
    ├── _setup/
    │   └── epc.setup.ts         # Proyecto Playwright que refresca la caché de EPCs (solo si casos-positivos corre)
    ├── validaciones/           # Tests unitarios de src/validators/ (sin API ni Oracle)
    │   ├── identificador.spec.ts
    │   └── email.spec.ts
    ├── casos-negativos/
    │   └── campos-invalidos.spec.ts   # Body inválido por campo vs. línea base medida
    └── casos-positivos/
        └── campos-limite.spec.ts      # Valores límite/equivalencia que deben aceptarse
```


# Recargas PSE (ambiente de pruebas)

- Servidor: Vía Rápida 2
- Inicio: 3/12/2026, 6:06:18 p. m. · Duración: 1 min 2 s
- Recargas: 1 · Aprobadas por el banco: 0 · Con error: 1
- Valor aprobado por el banco: $0

> En pruebas la recarga queda "Pendiente" en Vía Rápida hasta que el job de conciliación la aprueba; el saldo se refleja después.

| Usuario | Cuenta | Valor | Banco | Aprobación banco | Transacción PSE | CUS | TicketOfficeID | Estado Vía Rápida | Código autorización | Duración | Detalle |
|---|---|---|---|---|---|---|---|---|---|---|---|
| 6018601601 |  | 30000 | Error |  |  |  |  |  |  | 1 min 0 s | Falló en "abrir recargas (pop-ups / actualización de datos personales)": No se pudo hacer clic en "Recarga en linea": el botón no está en la página (URL https://192.168.110.3:8443/viaRapida-plus/#/dashboard-app; botones visibles: Recarga en linea \| Programa tu recarga \| Previous \| Next \| PQRS \| Chat) (captura: C:\Users\yeison.molina\Documents\00 Testing\DataVR\reports\capturas\recarga_6018601601_1796339239187.png) |
