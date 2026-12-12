## ¿Qué es un Stream?

Una característica relativamente nueva para Nginx, un Stream servirá para reenviar tráfico TCP/UDP
directamente a otra computadora en la red.

Si estás ejecutando servidores de juegos, FTP o servidores SSH esto puede ser muy útil.

Las **Etiquetas** (hasta 10) identifican el host; se hace clic en una de ellas en la lista para filtrar por ella.

### Balanceo de carga

**Añadir servidor**, bajo la fila de reenvío, envía un stream a más de un servidor. El selector **Método** aparece a partir de dos servidores:

- **Round robin**: los servidores se turnan (por defecto).
- **Menos conexiones**: la siguiente conexión va al servidor con menos conexiones abiertas. Bueno para conexiones de larga duración.
- **Hash**: la misma dirección de cliente llega siempre al mismo servidor.
- **Aleatorio (dos opciones)**: elige dos servidores al azar y usa el que tiene menos conexiones.

Cada servidor tiene las opciones **Peso** (un peso mayor recibe más conexiones), **Fallos máx.** y **Tiempo de fallo**, **Respaldo** (solo recibe conexiones cuando los demás servidores no están disponibles) e **Inactivo** (no recibe conexiones). El respaldo se rechaza con hash y aleatorio. Cada servidor necesita un puerto, también el puerto de reenvío (un socket `unix:` no lleva ninguno).

Los servidores se retiran tras solicitudes fallidas (fallos máx. dentro del tiempo de fallo) y vuelven pasado el tiempo de fallo. NPMpro no envía comprobaciones de estado.

TCP y UDP funcionan igual; UDP reparte por sesión de cliente de datagramas. El TLS hacia el upstream y el protocolo proxy se aplican por igual a cada servidor. No se pueden añadir servidores a un stream en `$server_port`, ni cuando el host de reenvío es un nombre `cu_` o contiene una variable (`$`); cambiar el puerto de reenvío a `$server_port` los elimina con un aviso. Un upstream `cu_` propio sigue siendo posible para configuraciones avanzadas (ver Load balancing en la wiki).

### Límite de conexiones

En la pestaña Avanzado, la tarjeta **Límite de conexiones** empieza cerrada con un resumen (**Desactivado**, o **Activado** con las conexiones y **simulación**); el interruptor de su título activa el límite y abre la tarjeta, para limitar cuántas conexiones puede mantener abiertas a la vez una IP de cliente hacia el stream. Las conexiones por encima de **Máx. de conexiones por IP de cliente** se cierran. Las conexiones TCP y las sesiones UDP se cuentan por separado. Un stream ve la dirección del cliente que se conecta a él, nunca `X-Forwarded-For`: detrás de un proxy TCP o un balanceador de carga, todos los clientes comparten una dirección y un límite. **Solo contar y registrar** registra lo que se rechazaría y no bloquea a nadie. Ningún escenario de CrowdSec lee estas líneas. Más en la wiki: Rate limiting (Streams).
