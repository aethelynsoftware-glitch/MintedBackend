# Estado MINTED — Backend

Estado: **READY_FOR_REVIEW** (propuesta de arranque; integración de proveedor pendiente).

Base: origin/main `eed65ff547dd458eb07a1500f951f9b8b8cc9b7a`. `Dockerfile.render` y el target Docker `paas` ejecutan migraciones, seed de producción y API en secuencia. El target predeterminado no cambia.

## Evidencia local

- `npm ci` correcto; la instalación reportó 19 vulnerabilidades moderadas. Tras generar Prisma con `npm run db:generate`, `npm run lint`, `npm run typecheck`, `npm run build` y `npm test` pasaron (17 suites, 65 pruebas). Sin generar el cliente, los cuatro fallaron en la primera ejecución.
- La auditoría identifica 19 avisos moderados de glob y minimatch propagados por herramientas de desarrollo. Los builds siguen instalándolas; las imágenes locales finales `paas` y Render ahora instalan solo dependencias de ejecución, incluyen Prisma explícitamente, obtuvieron cero avisos con `npm audit --omit=dev` y no contienen directorios de paquetes glob, minimatch ni jest. Esto no certifica la imagen base ni sustituye el análisis del despliegue; detalles en `DEPENDENCY-AUDIT.md`.
- PostgreSQL aislado: migración y seed ejecutados dos veces; el seed rechazó una identidad de cliente coincidente. `npm run test:db:integration` pasó 12 pruebas tras proporcionar `TEST_DATABASE_URL`; el primer intento falló por omitir esta variable.
- E2E QR autorizado en PostgreSQL aislado `minted_test`: `npm run test:e2e -- --runInBand orders-postgres.e2e-spec.ts -t QR` pasó 2 pruebas (30 omitidas por filtro). Cubre aprobación idempotente, acceso denegado y expiración con devolución de inventario; el test usa desarrollo y no valida Pages ni producción.
- El PR backend #2 propone un entorno local desechable con `NODE_ENV=test` y cookies Secure; la guía y evidencia de su implementación están en ese PR, no en esta rama. No es requisito técnico del #1 y no acredita pruebas en Pages o producción.
- Las imágenes reducidas `paas` y `Dockerfile.render` compilaron y arrancaron sin SMTP real; `/health` devolvió 200, también tras reiniciar `paas`. En una base aislada nueva `paas` aplicó las migraciones y ejecutó el seed; fallos de conexión de migración o credencial de seed detuvieron el arranque. En la imagen anterior `orders:expire` terminó correctamente y `mail:dispatch` falló sin SMTP.

## Bloqueos y siguientes acciones

- Validar la ruta del Dockerfile y el arranque real en Render, conectividad TLS Neon, topología de proxy, cookies y CORS; no se han comprobado despliegue ni producción.
- La API no programa tareas; se requiere un ejecutor externo verificable para expiración y outbox. Sin SMTP no se entregan mensajes. Ver README para consecuencias y configuración.
- QR mock está desactivado en producción incluso con `QR_MOCK_ENABLED=true`. El usuario autorizó pruebas en entorno aislado; QA debe verificar independientemente ese entorno y las pruebas de despliegue. No se ha habilitado la simulación en producción.
- QA debe revisar independientemente este PR y ejecutar las verificaciones pendientes. No se han completado casillas de Fase 3.
- Ambos PRs permanecen en borrador; revisar sus commits finales y comprobar el resultado combinado antes de integrarlos. La guía local solo existirá en `main` si se integra el #2.
