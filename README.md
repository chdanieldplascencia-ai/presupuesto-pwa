# Presupuesto semanal (PWA)

App para el celular que reemplaza la hoja **"Presupuesto semanal"**. La usan dos personas a la vez y los cambios
de una aparecen al instante en el teléfono de la otra. Funciona sin internet y sincroniza al volver.

- **Semana**: lo que entra y sale esta semana, agrupado por día. Tocas un concepto para marcarlo como
  pagado o cobrado, y la otra persona ve quién lo marcó.
- **Presupuesto**: las mismas secciones y fórmulas de la hoja (Semanal = 1, Quincenal = 24/52,
  Mensual = 12/52), con vista **por semana** o **por mes** (× 52/12).
- **Historial**: resumen de cada mes (lo esperado contra lo cobrado y pagado), con los pagos atrasados,
  los por venir y los ya hechos. Desde ahí también se pueden marcar pagos atrasados. Abajo está la
  **bitácora de cambios**: quién hizo qué, cuándo y qué había antes. Nadie puede editarla ni borrarla.
- **Ajustes**: el administrador (quien creó el hogar) invita o quita personas. Desde aquí se importa
  desde Google Sheets y se exportan a CSV el presupuesto, los pagos marcados y la bitácora.

Tecnología: HTML/JS sin framework + [Vite](https://vite.dev) + Firebase (Authentication y Firestore).
Al plan gratuito de Firebase (Spark) le sobra capacidad para dos personas.

---

## Configuración (una sola vez, unos 15 minutos)

### 1. Crear el proyecto de Firebase

1. Entra a <https://console.firebase.google.com> con tu cuenta de Google → **Crear un proyecto**.
   Ponle un nombre (ej. `presupuesto-casa`); Google Analytics no hace falta.
2. Menú **Compilación → Authentication → Comenzar**. En **Método de acceso** habilita:
   - **Google**
   - **Correo electrónico/contraseña**
3. Menú **Compilación → Firestore Database → Crear base de datos**.
   Ubicación: `nam5 (United States)` · Modo: **producción**.
4. En Firestore, pestaña **Reglas**: borra lo que hay, pega todo el contenido de
   [`firestore.rules`](firestore.rules) y da clic en **Publicar**.
5. ⚙️ **Configuración del proyecto → General → Tus apps →** ícono web `</>`. Registra la app
   (sin Firebase Hosting) y copia el objeto `firebaseConfig` que aparece.

### 2. Pegar la configuración

Abre [`src/firebase-config.js`](src/firebase-config.js) y llena los valores con los que copiaste. Estos valores
no son secretos: la seguridad la dan las reglas del paso 4, que solo dejan entrar a los correos del hogar.

### 3. Publicar la app

**Opción A: GitHub Pages (recomendada, no hace falta instalar nada)**

1. Sube esta carpeta a un repositorio de GitHub.
2. Cada cambio que subas a `main` se compila y se publica solo (rama `gh-pages`) en
   `https://TU-USUARIO.github.io/NOMBRE-DEL-REPO/`. Si la página no aparece, revisa en el repo
   **Settings → Pages** que diga *Deploy from a branch* · `gh-pages` · `/ (root)`.
3. En Firebase: **Authentication → Configuración → Dominios autorizados → Agregar dominio**:
   `TU-USUARIO.github.io`.

**Opción B: Firebase Hosting** (necesita Node.js en tu computadora)

```bash
npm install
npx firebase login
npx firebase use --add        # elige tu proyecto
npm run deploy                # compila y publica la app y las reglas
```

Queda en `https://TU-PROYECTO.web.app` (ese dominio ya viene autorizado).

### 4. Instalar en los celulares

- **Android (Chrome)**: abre la dirección → menú ⋮ → **Instalar app**.
- **iPhone (Safari)**: abre la dirección → botón Compartir → **Agregar a pantalla de inicio**.

> En iPhone, "Entrar con Google" a veces no funciona dentro de la app instalada (es una limitación de iOS).
> Si pasa, usen **correo y contraseña**: la app pide confirmar el correo con un enlace.

### 5. Primer uso

1. La primera persona entra y toca **Crear hogar**.
2. En **Ajustes → Quiénes tienen acceso**, agrega el correo de la otra persona. Cuando esa persona
   entre con ese correo, verá el mismo hogar.
3. **Ajustes → Importar desde Google Sheets**: en la hoja, pestaña *Semanal*, selecciona de A1 hasta la
   última fila de la columna E, copia y pega. Revisas la lista y das clic en **Importar**.
   Los textos de "Día de pago" ("Jueves", "Día 25 de cada mes", "Del 1 al 10 de cada mes", "Primer jueves de
   cada mes"…) se convierten solos en fechas.

---

## Cómo se marcan los pagos

Cada pago se marca **por periodo**: los semanales por semana, los mensuales por mes y los quincenales por
quincena. Por ejemplo, si "Colegiatura (del 1 al 10)" cae en dos semanas y lo marcas en la primera, en la
segunda ya aparece pagado. Lo mensual sin día fijo (ej. "Luz: cada mes") sale en *Sin día fijo* todas las
semanas de ese mes, para que no se olvide; al marcarlo una vez queda pagado en todas.

## Desarrollo

```bash
npm install
npm run dev            # sin configurar Firebase arranca en "modo local" (solo este navegador)
npm run dev:emulador   # con emuladores de Firebase (necesita Java)
npm test               # pruebas de cálculos, fechas e importación
npm run test:reglas    # pruebas de las reglas de seguridad (emulador, necesita Java)
```

Estructura:

| Archivo | Qué hace |
|---|---|
| `src/calc.js` | Fórmulas de la hoja, fechas de pago e importación/exportación. Sin dependencias. |
| `src/store.js` | Datos: Firebase (nube) o localStorage (modo local). |
| `src/main.js` | Pantallas y acciones. |
| `firestore.rules` | Quién puede leer y escribir. |
| `scripts/iconos.mjs` | Regenera los íconos PNG desde `public/icon.svg`. |

Datos en Firestore:

```
hogares/{id}                 nombre, admin, miembros: [correos]
hogares/{id}/conceptos/{id}  seccion, nombre, monto, frecuencia, pago, orden
hogares/{id}/pagos/{conceptoId__periodo}   conceptoId, periodo, monto, nombre, seccion, actualizadoPor
hogares/{id}/bitacora/{id}   tipo, texto, por, porEmail, cuando (+ conceptoId, periodo, monto, cambios)
```
