# Plan de ejecución MINTED

Las tareas permanecen pendientes hasta disponer de evidencia y PRs revisados. Coordinar cambios entre ambos repositorios y validar cada uno con los comandos de AGENTS.md.

## Fase 1: proxy y arranque PaaS
- [ ] Frontend: verificar y blindar functions/api/[[path]].js para el origen exacto https://mintedbackend.onrender.com, rutas /api/*, métodos, query y body; rechazar destinos y redirecciones inseguras, y evitar caché de respuestas sensibles.
- [ ] Frontend: probar reenvío de Cookie, múltiples Set-Cookie independientes, X-CSRF-Token, X-Order-Access-Token e Idempotency-Key en el runtime de Pages; cubrir errores, timeout y cabeceras de IP falsificadas. Confirmar compatibilidad de getAll/getSetCookie en el runtime real.
- [ ] Backend: diseñar arranque PaaS para Render Free que ejecute en orden prisma migrate deploy, db:seed:prod idempotente y start:prod, deteniéndose ante errores; evitar carreras y cambios destructivos. Verificar que el método de despliegue elegido disponga de Prisma CLI, esquema y migraciones: la imagen production actual no los incluye.
- [ ] Backend: probar migraciones y seed repetidos en una base aislada, conflicto de identidad admin, reinicio y fallo seguro; documentar build/start y sus dependencias, sin imprimir credenciales.

## Fase 2: configuración y procesos
- [ ] Backend: verificar env.validation.ts, inicialización de AppModule y orders:expire/mail:dispatch sin credenciales SMTP reales; conseguir arranque seguro de la API sin simular entregas exitosas y explicitar capacidades de correo pendientes.
- [ ] Backend: definir ejecución viable y verificable de expiración de órdenes y outbox en Render Free, con frecuencia, concurrencia, reintentos y consecuencias de indisponibilidad; no asumir que un web service ejecuta tareas periódicas ni que un cron gratuito existe.
- [ ] Ambos: documentar checklist exacto, valores permitidos, obligatoriedad por entorno, ubicación y propósito de variables de Neon, Render y Cloudflare Pages, derivado del código y despliegue reales; usar marcadores, jamás secretos. Incluir DATABASE_URL TLS, NODE_ENV, PORT, JWT_SECRET, CORS_ORIGIN, TRUST_PROXY_HOPS según topología comprobada, COOKIE_DOMAIN, QR_MOCK_ENABLED, SEED_ADMIN_EMAIL/SEED_ADMIN_PASSWORD, configuración de correo y API_ORIGIN. Distinguir opcionales, valores por defecto y Stripe legado; validar necesidad y alcance del seed.
- [ ] Verificar que la conexión Neon y el proxy de confianza correspondan a la topología real, y que la configuración de cookies y CORS funcione desde el dominio Pages de producción.

## Fase 3: verificación E2E

Propuesta staging QR: revisar `docs/staging-qr-proposal.md` y la puerta de ingreso del entrypoint separado; la identidad de Neon, el proxy Pages autenticado y el fixture remoto siguen sin verificar. No implica despliegue ni finalización de QA.
- [ ] QA: comprobar despliegues y /health (incluida conexión a base de datos), estado y logs saneados; registrar URLs, versiones y fecha.
- [ ] QA: comprobar CSRF, cookies y login admin de aethelynsoftware@gmail.com sin registrar credenciales ni tokens, además de acceso denegado cuando corresponda.
- [ ] QA: comprobar catálogo, carrito y creación de orden mediante el dominio Pages, con idempotencia e inventario y QR mock; usar datos y producto de prueba acordados, sin cobro real. Verificar o limpiar los datos de prueba mediante un procedimiento seguro y autorizado.
- [ ] QA: adjuntar evidencia sin secretos, confirmar estado de workers y limitaciones reales, y actualizar STATUS.md mediante PR.
