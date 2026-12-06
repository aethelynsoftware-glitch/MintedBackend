# Estado MINTED — Backend

Estado: **READY_FOR_REVIEW** (propuesta de arranque; integración de proveedor pendiente).

Base: origin/main `eed65ff547dd458eb07a1500f951f9b8b8cc9b7a`. El target Docker `paas` ejecuta migraciones, seed de producción y API en secuencia. El target predeterminado no cambia.

## Evidencia local

- `npm ci` correcto; la instalación reportó 19 vulnerabilidades moderadas. Tras generar Prisma con `npm run db:generate`, `npm run lint`, `npm run typecheck`, `npm run build` y `npm test` pasaron (17 suites, 65 pruebas). Sin generar el cliente, los cuatro fallaron en la primera ejecución.
- PostgreSQL aislado: migración y seed ejecutados dos veces; el seed rechazó una identidad de cliente coincidente. `npm run test:db:integration` pasó 12 pruebas tras proporcionar `TEST_DATABASE_URL`; el primer intento falló por omitir esta variable.
- La imagen `paas` compiló y arrancó sin SMTP real; `/health` devolvió 200 antes y después de reiniciar. `orders:expire` terminó correctamente; `mail:dispatch` falló sin SMTP. La entrada detuvo el arranque en fallos simulados de migración y seed.

## Bloqueos y siguientes acciones

- Validar selección de target y arranque reales en Render, conectividad TLS Neon, topología de proxy, cookies y CORS; no se han comprobado despliegue ni producción.
- La API no programa tareas; se requiere un ejecutor externo verificable para expiración y outbox. Sin SMTP no se entregan mensajes. Ver README para consecuencias y configuración.
- QR mock está desactivado en producción incluso con `QR_MOCK_ENABLED=true`. QA necesita un entorno aislado o una decisión y controles explícitos antes de cualquier prueba de pedidos; no se ha habilitado la simulación.
- QA debe revisar independientemente este PR y ejecutar las verificaciones pendientes. No se han completado casillas de Fase 3.
