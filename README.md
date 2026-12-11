# Libro de Reclamaciones Virtual — Colegio Star

Formulario público conforme al D.S. 011-2011-PCM (Anexo I) + panel interno de gestión.

- `/` — formulario para padres y público.
- `/admin` — panel de gestión (usuario y clave). KPIs, semáforo de plazos, filtros, detalle, respuesta al reclamante, exportación CSV.

## Stack
- Node 22 / Express → Render (web service)
- Supabase (PostgreSQL) → proyecto `libro-reclamaciones`
- Correos con la hoja en PDF: Make → Gmail de Google Workspace (librodereclamaciones@star.edu.pe); Resend como alternativa

## Base de datos (`supabase/migrations/`)

| Tabla | Qué guarda | Relaciones |
|---|---|---|
| `proveedor` | Razón social, RUC, dirección, correo, plazo (1 fila) | — |
| `sedes` | Próceres, Ciruelos I, Ciruelos II, Campoy | ← reclamaciones |
| `tipos_documento` | DNI, CE, Pasaporte, RUC + patrón de validación | ← personas |
| `personas` | Reclamantes y apoderados (únicos por documento) | ← reclamaciones (reclamante, apoderado) |
| `correlativos` | Último N° por año | ← reclamaciones |
| `reclamaciones` | La hoja: tipo, detalle, pedido, fecha límite, estado, categoría, área | → sedes, personas, estados, categorías, áreas |
| `estados_reclamacion` | pendiente, en revisión, respondido, cerrado | ← reclamaciones, historial |
| `categorias` | Motivo (lo asigna el colegio) | ← reclamaciones |
| `areas_responsables` | Área que atiende | ← reclamaciones |
| `respuestas` | Observaciones y acciones del proveedor, fecha, en plazo (1:1) | → reclamaciones |
| `historial_estados` | Cada cambio de estado con usuario (automático, por trigger) | → reclamaciones |
| `notificaciones` | Cada correo enviado o fallido | → reclamaciones |
| `feriados` | Feriados nacionales para los días hábiles | — |

Funciones: `registrar_reclamacion` (todo en una transacción, con numeración sin duplicados),
`registrar_respuesta`, `actualizar_gestion`, `sumar_dias_habiles`, `dias_habiles_entre`.
Vistas para el panel: `v_reclamaciones`, `v_resumen_sede`, `v_resumen_mensual`.

Seguridad: RLS activo en todas las tablas y sin acceso para `anon`/`authenticated`. Solo el servidor (service_role) lee y escribe.

## Variables de entorno (Render → Environment)
| Variable | Descripción |
|---|---|
| SUPABASE_URL | URL del proyecto (ya configurada) |
| SUPABASE_SERVICE_ROLE_KEY | Supabase → Project Settings → API Keys → `service_role` / secret. **Secreta.** |
| MAIL_WEBHOOK_URL | Webhook de Make que envía por Gmail del colegio (recomendado). **Secreta.** |
| RESEND_API_KEY | Alternativa: API key de Resend. **Secreta.** |
| MAIL_TO | Correo que recibe las hojas |
| MAIL_FROM | Remitente. Hasta verificar star.edu.pe en Resend: `Libro de Reclamaciones <onboarding@resend.dev>` |
| ADMIN_USERS | Usuarios del panel: `Nombre:clave,Otro:clave2` |

## Mantenimiento (Supabase → Table Editor)
- Cambiar razón social, RUC o dirección: tabla `proveedor`.
- Agregar o desactivar una sede: tabla `sedes` (`activa`).
- Cada año: agregar los feriados del año siguiente en `feriados`.

## Local
```
cp .env.example .env   # completar
npm install
node --env-file=.env server.js
```
