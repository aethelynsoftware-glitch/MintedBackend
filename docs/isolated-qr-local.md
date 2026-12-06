# Entorno QR local y efímero

Estado: READY_FOR_REVIEW; QR local solamente, despliegue real y QA independientes pendientes.

Para verificar el modo de prueba sin credenciales ni datos reales, desde este repositorio usa Docker local en Linux, Node y curl:

```sh
sh scripts/isolated-qr-local.sh --smoke
```

El comando construye el target Docker `migration`, crea un PostgreSQL nuevo sin publicar su puerto, aplica las migraciones y añade un producto sintético a una base de nombre aleatorio. La API se ejecuta en `NODE_ENV=test` con `QR_MOCK_ENABLED=true`, cookies `Secure`, Stripe legado y demo reset deshabilitados, sin correo ni seed productivo. El smoke comprueba CSRF, cookies, pedido QR, idempotencia, acceso denegado sin token, aprobación mock, inventario y número de eventos; no imprime tokens o cookies.

Sin `--smoke`, el comando mantiene la API accesible solo mediante un puerto aleatorio de `127.0.0.1` hasta Ctrl+C. El fixture permite una compra de invitado, no crea un administrador ni habilita envío de correo. Los navegadores suelen tratar loopback como contexto seguro, pero esto no reemplaza verificar cookies mediante HTTPS en Pages. No utilizar este entorno para datos reales ni exponer su puerto por proxy o túnel.

El script exige un contexto Docker con socket Unix y `DOCKER_HOST` vacío, genera sus propias credenciales y URL y no acepta una base proporcionada por el usuario. Un socket Unix puede ser un proxy a un daemon remoto: antes de ejecutar, verificar por separado que el daemon y el host son locales y confiables. Crea y comprueba una red bridge interna exclusiva por ejecución y verifica que no exista ruta hacia una dirección reservada de prueba, sin publicar puertos Docker; un relay Node del host expone solo la API en loopback. Si el host no puede alcanzar la red interna, falla cerrado. Un administrador de Docker o el host aún pueden alcanzar o modificar los recursos: esto no es aislamiento frente a actores privilegiados ni prueba universal de ausencia de salida.

Los contenedores sin volúmenes y la red creada se eliminan al detenerse; el tag de imagen local permanece. Una terminación forzosa o caída de Docker puede impedir la limpieza automática: inspeccionar los recursos locales antes de una limpieza manual autorizada. El fixture SQL tiene comprobaciones adicionales de nombre y estado inicial, pero no debe ejecutarse de forma independiente ni contra otra base. Esta prueba local no verifica Pages, proveedores, políticas de acceso ni el despliegue real; producción mantiene QR mock deshabilitado.
