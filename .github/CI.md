# Backend CI

El workflow `checks.yml` propone checks de lint, tipos, build y test con Node 24.14.0 y generación Prisma. Un job adicional usa PostgreSQL efímero y datos sintéticos para las pruebas de constraints y QR. Ese PostgreSQL usa autenticación `trust` únicamente en la red temporal del job y no publica puertos; no usar esa configuración para servicios reales. El job no recibe secretos, credenciales ni datos de producción, no ejecuta el seed y elimina sus contenedores al terminar mediante el runner.

El archivo E2E existente establece internamente `NODE_ENV=development` y valores ficticios de Stripe para sus fixtures, aunque el job arranque en `test`. El filtro solo selecciona casos QR; esta ejecución no verifica cookies `Secure` en modo test ni acceso al runtime de Pages y no usa credenciales reales.

Los tests se registran con un resumen saneado para evitar exponer valores de cookies o tokens en errores. Si falla, reproducir localmente con datos ficticios y sanitizar el diagnóstico. La ejecución local no demuestra que GitHub Actions esté habilitado, que el check se haya publicado ni que sea obligatorio; verificar el run real y su commit, y actualizar PLAN.md y STATUS.md mediante un PR tras obtener evidencia. La revisión independiente y la validación real de Pages y proveedores siguen siendo necesarias.
