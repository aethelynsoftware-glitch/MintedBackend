# MINTED: reglas de operación

## Roles y flujo
- Tech Lead: define arquitectura, prioriza PLAN.md, resuelve bloqueos y revisa riesgos entre repositorios.
- Builder: parte de origin/main actualizado, crea ramas feat/* por cambio atómico, implementa, valida y abre PRs hacia main con alcance, evidencia y dependencias entre repositorios. No fusiona sus propios PRs ni hace push directo a main.
- QA & Release: revisa código, seguridad y pruebas de forma independiente; verifica checks y estado exacto del PR; fusiona únicamente PRs aprobados y verdes, y verifica el despliegue. No incorpora cambios ajenos ni omite protecciones.
- La inicialización de estos tres documentos en main es la única excepción autorizada al flujo de PR. No supone autorización para futuros pushes directos.
- Actualizar PLAN.md y STATUS.md mediante PR con evidencia, bloqueos y siguiente acción. No marcar una fase completa sin pruebas comprobables.

## Seguridad y validación
- Nunca incluir ni imprimir secretos, tokens, cookies, contraseñas, URL de conexión con credenciales o datos personales en código, commits, PR, registros o capturas. Utilizar el almacén de secretos de cada proveedor y datos de prueba seguros.
- Mantener cookies HttpOnly/SameSite, CSRF, rotación de refresh tokens, idempotencia e inventario atómico. No debilitar protecciones para que pase un test. Pagos nuevos usan QR mock detrás del proveedor; Stripe es exclusivamente legado, sin nuevos cobros.
- Antes de abrir o fusionar cada PR ejecutar npm ci y npm run lint, npm run typecheck, npm run build y npm test en cada repositorio afectado; añadir pruebas de integración pertinentes. Documentar comandos, resultados y cualquier requisito externo; una prueba omitida o fallida bloquea el merge hasta su resolución.
- Verificar que migraciones y seed sean idempotentes y no destructivos; nunca ejecutar resets, seeds de demo, operaciones destructivas o pruebas con pedidos/pagos reales sin autorización explícita. No desplegar configuraciones inseguras.

## Protocolo de parada
- Detener la operación afectada ante secretos expuestos, riesgo de pérdida de datos, fallo de seguridad, permisos insuficientes, tests fallidos, conflictos no entendidos o estado remoto incierto. Registrar evidencia sin secretos y avisar al Tech Lead; no saltar controles ni repetir operaciones de efecto incierto sin verificar su resultado.
- Si falta acceso, credenciales o una decisión de producto, dejar STATUS.md con bloqueo y siguiente acción concreta. No afirmar éxito de CI, merge o despliegue sin comprobarlo.
