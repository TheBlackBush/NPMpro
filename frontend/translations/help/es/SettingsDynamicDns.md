## DNS dinámico

Cómo NPMpro mantiene los registros de la pestaña DNS dinámico (Certificados) apuntando a su dirección pública. No se comprueba nada hasta que se activa un registro.

Una variable definida en el contenedor prevalece sobre la interfaz y bloquea el campo (el campo muestra una insignia de candado como "Definido por DDNS_PERIOD"). Usa la interfaz para todo lo que no esté definido en el contenedor.

- **Comprobar cada**: con qué frecuencia se comprueban los registros, de `1m` a `24h` (por ejemplo `5m` o `1h30m`). Por defecto: `5m`. Variable: `DDNS_PERIOD`. Un cambio reinicia el temporizador.
- **Tiempo de espera**: el tiempo mínimo entre dos escrituras de un registro, en el mismo formato. Por defecto: `5m`. Variable: `DDNS_COOLDOWN`.
- **Servicios de dirección IPv4** y **Servicios de dirección IPv6**: de 2 a 10 URL `https://` que responden con la dirección pública. Una dirección nueva solo se escribe cuando un segundo servicio la confirma; una dirección sin cambios se acepta de uno solo. Los servicios IPv6 solo se consultan mientras un registro activado necesite IPv6. Variables: `DDNS_IPV4_SERVICES`, `DDNS_IPV6_SERVICES` (separadas por espacios). Se rechaza un servicio en este host, en una dirección de enlace local (como los metadatos de la nube) o en una dirección multicast o reservada; las direcciones de la red local privada están permitidas.
- **Servidores DNS para las comprobaciones**: solo para consultar el nombre de un registro antes de preguntar al proveedor (split horizon); los servicios de dirección y los proveedores usan siempre los resolutores del contenedor. Vacío usa también aquí los resolutores del contenedor. Una dirección IPv4, o una dirección IPv6 entre corchetes, con un puerto opcional. Variable: `DDNS_RESOLVER` (separados por espacios).

Los registros se añaden en la pestaña DNS dinámico con una credencial DNS de un proveedor que pueda actualizar registros.

Un registro guardado se actualiza de inmediato en segundo plano: muestra Actualizando y después el resultado. Durante una restauración o un traslado de la base de datos, o mientras la dirección pública es desconocida, la actualización espera al siguiente ciclo.

Al eliminar un registro se pregunta **Eliminarlo también en el proveedor**. La casilla está marcada cuando NPMpro creó el registro, y sin marcar cuando el registro ya existía o NPMpro no puede saberlo (registros antiguos). Está desactivada, con el motivo, para los proveedores sin llamada de eliminación (por ejemplo DuckDNS, Namecheap o HTTP personalizado) y para los registros de alias. Solo Cloudflare, DigitalOcean, Hetzner Cloud, Gandi, OVH, deSEC y Porkbun pueden eliminar. Solo se elimina una dirección que NPMpro escribió y que sigue ahí; un registro con otro valor se deja en el proveedor. Si la eliminación falla, el registro queda desactivado con **Reintentar** o **Quitar solo la fila de NPMpro**.
