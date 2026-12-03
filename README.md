# Control de Asistencia — Bitácora

## Práctica: servidor local (esta copia)

Todo corre en una sola laptop, sin nube y sin Firebase:

| Pieza | Dónde | Puerto |
|---|---|---|
| Gestor de base de datos (MongoDB 8, con usuarios y roles) | `servidor-db/` | 27018, solo dentro de la laptop |
| API + aplicación web (Node/Express sirve `docs/`) | `backend/` | 3000, abierto a la red |
| Dashboard de consumo de datos en tiempo real | `backend/dashboard/`, `backend/consumo.js` | 3001, solo dentro de la laptop |

1. **Solo la primera vez:** doble clic en `preparar.bat`. Crea los usuarios de MongoDB, `backend/.env`,
   usuarios y materias de ejemplo y `CREDENCIALES.txt` (no se sube a git).
2. **Cada vez:** doble clic en `iniciar.bat`. Abre la ventana de MongoDB, arranca la API y abre el dashboard.
   La consola y el dashboard muestran la dirección que abren los clientes (`http://<IP de la laptop>:3000`);
   cambia con cada red.
3. Para apagar: Ctrl+C en la ventana de la API y en la de MongoDB.

El reporte de consumo queda en `backend/consumo/consumo_<fecha>.csv` (una fila por segundo). Desde el
dashboard también se descarga el consumo por cliente. Requisitos: Node 22 y MongoDB Server 8 (`mongod` en el PATH).

---

App de control de asistencia docente. Migrada de Firebase a **MongoDB + API propia**.

Las materias y los profesores se administran desde la pestaña **Catálogos**.
Los usuarios `admin` pueden agregarlos o eliminarlos; `admin_lectura` solamente
puede consultarlos. Eliminar una opción no modifica los registros históricos.

Cada materia se asigna a uno o varios grupos mediante su código. Se aceptan
`RBM11` a `RBM59` para TSU y `IMTM11` a `IMTM59` para Ingeniería: el primer
número identifica el cuatrimestre y el segundo identifica el grupo. Por ejemplo,
una materia compartida por los dos grupos de primer cuatrimestre puede asignarse
a `RBM11, RBM12`.

```
frontend/   → HTML/CSS/JS estático, se sube a GitHub Pages
backend/    → API en Node + Express, se sube a Render (u otro hosting con Node)
```

## 1. Base de datos (MongoDB Atlas)

1. Crea una cuenta gratis en [mongodb.com/atlas](https://www.mongodb.com/atlas) y un cluster **M0 (gratis)**.
2. En **Database Access**, crea un usuario de base de datos con contraseña.
3. En **Network Access**, permite solo los rangos de salida del servicio que ejecuta el backend y las IP administrativas que necesiten acceso.
4. En **Database → Connect → Drivers**, copia la cadena de conexión (empieza con `mongodb+srv://...`).

## 2. Backend (Render)

1. Sube la carpeta `backend/` a un repositorio de GitHub (puede ser este mismo repo).
2. En [render.com](https://render.com), **New → Web Service**, conecta el repo y selecciona la carpeta `backend/` como *Root Directory*.
3. Configura:
   - **Build Command:** `npm install`
   - **Start Command:** `npm start`
4. En **Environment**, agrega estas variables:
   - `MONGODB_URI` → la cadena de conexión de Atlas (agrégale el usuario/contraseña que creaste)
   - `JWT_SECRET` → genera una con: `node -e "console.log(require('crypto').randomBytes(48).toString('hex'))"`
   - `FRONTEND_ORIGIN` → la URL de tu GitHub Pages, ej. `https://tuusuario.github.io`
   - `TRUST_SINGLE_PROXY=true` → úsala solo si verificaste que todas las peticiones llegan por un único proxy de confianza que escribe la IP del cliente en `X-Forwarded-For`. De lo contrario, el límite por origen utiliza la IP de la conexión directa.
5. Despliega. Cuando termine, copia la URL que te da Render (ej. `https://bitacora-backend.onrender.com`).

### Crear el primer administrador

Con el repo del backend clonado en tu máquina y tu `.env` local apuntando al mismo `MONGODB_URI` de Atlas:

```bash
cd backend
npm install
node scripts/crearAdmin.js tuMatricula "Tu Nombre" "TU_CONTRASEÑA_TEMPORAL"
```

Usa una contraseña temporal de al menos 6 caracteres y hasta 72 bytes en UTF-8. Una matrícula nueva crea un administrador. Una matrícula de administrador existente conserva la cuenta y recibe una nueva contraseña temporal al ejecutar este comando.

## 3. Frontend (GitHub Pages)

1. Abre `frontend/app.js` y en la primera línea cambia:
   ```js
   const API_BASE = 'https://TU-BACKEND.onrender.com';
   ```
   por la URL real que te dio Render en el paso anterior.
2. En GitHub: **Settings → Pages**, selecciona la rama y la carpeta `/frontend` como fuente (o `/root` si subes esos 3 archivos sueltos a un repo aparte).
3. Espera unos minutos y tu app queda en `https://tuusuario.github.io/Control-de-asistencia-/`.

## Notas

- El plan gratis de Render "duerme" el backend tras un rato sin uso; la primera petición después de eso tarda ~30-50 segundos en responder (es normal, no está roto).
- Los tokens de sesión duran 12 horas; después de eso hay que volver a iniciar sesión.
- Nunca subas tu archivo `.env` real (con las contraseñas) a GitHub — el `.gitignore` del backend ya lo excluye.
