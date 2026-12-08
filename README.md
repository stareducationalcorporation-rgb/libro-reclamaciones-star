# Libro de Reclamaciones Virtual — Colegio Star

Formulario web conforme al D.S. 011-2011-PCM (Anexo I). Al enviar una hoja:
1. Asigna N° correlativo (000001-2026) y código (LR-STAR-2026-000001), reinicia cada año.
2. La guarda en Supabase (tabla `reclamaciones`) con fecha límite de 15 días hábiles.
3. Envía la hoja en PDF por Resend a `MAIL_TO` y una copia al reclamante.

## Stack
- Node 20+ / Express (Render, web service)
- Supabase (Postgres) — proyecto `libro-reclamaciones`
- Resend (correo)

## Variables de entorno
| Variable | Descripción |
|---|---|
| SUPABASE_URL | URL del proyecto Supabase |
| SUPABASE_SERVICE_ROLE_KEY | Clave service_role (Supabase → Project Settings → API). Secreta. |
| RESEND_API_KEY | API key de Resend. Secreta. |
| MAIL_TO | Correo que recibe las hojas |
| MAIL_FROM | Remitente. Mientras el dominio no esté verificado en Resend: `onboarding@resend.dev` |
| RAZON_SOCIAL, RUC, DIRECCION | Datos del proveedor que salen en la hoja |
| SEDES | Lista separada por comas |

## Local
```
cp .env.example .env   # completar
npm install
node --env-file=.env server.js
```

## Atender reclamos
En Supabase → Table Editor → `reclamaciones`: actualizar `estado`, `fecha_respuesta` y `observaciones_proveedor`.
Actualizar la lista `FERIADOS` en `lib/config.js` cada año.
