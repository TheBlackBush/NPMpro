## ¿Qué es un Host Proxy?

Un Host Proxy es la puerta de entrada de un servicio web. Los visitantes abren tu dominio en NPMpro, y NPMpro reenvía la petición al servicio que hay detrás. También puede añadir TLS (HTTPS) para servicios que no lo tienen. Los Hosts Proxy son el uso más común de NPMpro.

Usa **Clonar** en el menú del host para copiar un host en una nueva ventana de alta. La copia empieza sin los nombres de dominio, porque un dominio solo puede pertenecer a un host habilitado.

### Detalles

- **Nombres de Dominio**: los nombres que usan los visitantes. Obligatorio. Para un certificado nuevo, los comodines (`*.example.com`) necesitan el desafío DNS. El campo sugiere los dominios de tus credenciales DNS y los nombres ya en uso. Se puede escribir cualquier otro nombre.
- **Descripción**: opcional, una línea (hasta 255 caracteres) que dice para qué sirve el host. Se muestra bajo los nombres de dominio en la lista y la búsqueda la encuentra.
- **Esquema**: cómo habla NPMpro con el servicio: `http://`, `https://`, `grpc://`, `grpcs://`, `path` (servir archivos o PHP desde una carpeta) o `empty` (sin upstream). Por defecto `http://`. Un cambio de esquema desactiva las opciones que no le corresponden.
- **Nombre de host / IP / ruta de reenvío**: la dirección del servicio. Puedes añadir una subruta, por ejemplo `127.0.0.1/path`. Con `path`, introduce en su lugar una carpeta. Monta tus archivos bajo `/var/www`; solo los administradores pueden usar una carpeta fuera de ella. Un nombre que empieza por `cu_` apunta a tu propio bloque upstream de nginx (consulta Load balancing en la wiki).
- **Puerto**: opcional. Con `path` es la versión de PHP.
- **Grupo**: una etiqueta libre que mantiene ordenadas las listas largas.
- **Etiquetas**: hasta 10 etiquetas, por ejemplo "Producción" o "laboratorio casero". Se escribe una etiqueta y se confirma con Intro; se sugieren las etiquetas ya usadas en cualquier host. Un clic en una etiqueta de la lista muestra solo los hosts que la tienen.
- **Opciones** (todas desactivadas por defecto):
  - **Enviar la cabecera noindex y bloquear algunos user agents de bots**: pide a los buscadores que no indexen el sitio y bloquea algunos rastreadores.
  - **Desactivar CrowdSec AppSec**: desactiva CrowdSec AppSec solo para este host. Solo tiene efecto si AppSec está configurado.
  - **Desactivar la detección de bots**: desactiva solo la detección de bots de CrowdSec, para hosts a los que se conectan aplicaciones. Las demás comprobaciones de AppSec siguen activas. Necesita una pequeña regla en CrowdSec; mientras falte, el interruptor aparece atenuado para los administradores, con un enlace a los pasos. Cada ubicación personalizada tiene su propio interruptor.
  - **Desactivar el búfer de solicitudes**: para upstreams http y https. Deja el búfer activado salvo que subas archivos grandes por un enlace rápido y estable. Desactivar el búfer de solicitudes también desactiva AppSec.
  - **Activar la compresión en el upstream**: deja que el servicio comprima sus propias respuestas. Déjalo desactivado salvo que el servicio lo necesite. No para `path` ni `empty`.
  - **Activar fancyindex**: muestra un listado de archivos cuando una carpeta no tiene archivo de índice. Solo para `path`.
- **Búfer de respuestas**: cómo llegan al cliente las respuestas del servicio, para upstreams http y https. **Activado (auto)** (por defecto) sirve para la mayoría de los servicios. **Solo RAM** nunca escribe respuestas en disco. **Desactivado** las reenvía según llegan, para flujos en vivo y eventos enviados por el servidor. Con **(auto)** el servicio puede cambiarlo para una respuesta con la cabecera `X-Accel-Buffering`; **(forzado)** ignora esa cabecera. Cada location personalizada tiene su propia opción.
- **X-Frame-Options**: `SAMEORIGIN` (por defecto), `DENY`, `none` (quita la cabecera) o `upstream` (conserva lo que envía el servicio).
- **Auth Request**: pone un inicio de sesión o una comprobación de bots delante del host (Anubis, Tinyauth, OAuth2 Proxy, VoidAuth, Authelia, Authentik). Por defecto `none`. **Upstream de Auth Request** es opcional; vacío usa el valor por defecto de Configuración, Autenticación delegada.
- **Listas de acceso globales**: **Accesible Públicamente** (por defecto, sin inicio de sesión) o **Personalizada**, una o varias listas de acceso.

Los websockets siempre están activados.

### DNS

- **En la pestaña Detalles**: una línea **DNS** resume los nombres: cuántos llegan a esta instancia, apuntan a otro sitio o no tienen dirección, y cuántos aún no se han comprobado. **Abrir la pestaña DNS** lleva a la pestaña.
- **Pestaña DNS**: una fila por nombre de dominio con su estado (un icono y una palabra) y, si el host lo tiene, el registro que NPMpro mantiene para él. Un host nuevo debe guardarse antes de poder comprobar sus nombres.
- **Comprobar de nuevo**: vuelve a leer el DNS de los nombres y muestra cuándo se comprobaron por última vez. La comprobación solo lee; no cambia nada.
- **Crear registro**: los usuarios que pueden gestionar registros DNS pueden marcar un nombre. Al guardar se crea su registro en el proveedor de DNS, y la fila indica qué se creará. Si NPMpro no puede confirmar que este servidor responde, confirmas tú que los puertos 80 y 443 llegan a él.
- **Menú de la fila** (los tres puntos): **Mantener actualizado** (abre la ventana del registro de DNS dinámico para el nombre), **Adoptar y actualizar**, **Dejar como está** y **Eliminar de nuevo en el proveedor**, según lo que se aplique al registro del nombre.
- **Nombres que este host ya no tiene**: registros de nombres que se quitaron del host, con las mismas acciones.

NPMpro comprueba los nombres del host en segundo plano tras un guardado cuando el host es nuevo, sus nombres cambiaron o sus registros DNS cambiaron (un nombre marcado, desmarcado o convertido); la lista y esta pestaña muestran el resultado cuando está listo. Cualquier otro guardado no vuelve a comprobar.

Un nombre cubierto por un comodín (por ejemplo `*.example.com`) puede usar el comodín o tener su propio registro. En un host nuevo elige **Usar el comodín** (el valor por defecto: no se crea nada) o **Registro propio**. En un host guardado, **Convertir en registro propio** crea al guardar el registro propio del nombre; el comodín se mantiene. **Convertir en comodín** elimina al guardar el registro propio que creó NPMpro, de modo que el comodín vuelve a responder; un registro adoptado nunca se elimina, así que no tiene Convertir en comodín. Cuando un nombre ya tiene otro registro, **Convertir en registro propio** lo asume en el mismo guardado y escribe la dirección de este servidor. Cuando el nombre tiene varios valores o un CNAME, elimínalos primero en el proveedor. **Deshacer** revierte una conversión antes de guardar.

No cambia nada en el proveedor a menos que se marque un nombre.

### Ubicaciones Personalizadas

Una ubicación envía una ruta del host (por ejemplo `/api/`) a otro servicio. Cada una tiene **Habilitado**, una ruta con un tipo de coincidencia opcional (`=`, `~`, `~*`, `^~` o `@`), su propio esquema, host, puerto, opciones, Auth Request y listas de acceso. Su lista de acceso puede ser **Global**, que usa las listas del host. No hereda el Auth Request del host. Añade una barra final a una ruta salvo que quieras coincidencia por prefijo. Los administradores pueden añadir configuración de nginx propia por ubicación con el botón del engranaje.

### Balanceo de carga

**Añadir servidor**, bajo la fila de reenvío, envía un host (o una ubicación personalizada) a más de un servidor. El selector **Método** aparece a partir de dos servidores:

- **Round robin**: los servidores se turnan (por defecto).
- **Menos conexiones**: la siguiente solicitud va al servidor con menos conexiones abiertas. Bueno para solicitudes largas y websockets.
- **Hash de IP**: la misma dirección de cliente llega siempre al mismo servidor. Bueno para aplicaciones que guardan las sesiones en un solo servidor.
- **Hash**: lo mismo, pero sobre la dirección del cliente, la URI de la solicitud o el nombre de host.
- **Aleatorio (dos opciones)**: elige dos servidores al azar y usa el que tiene menos conexiones.

Cada servidor tiene las opciones **Peso** (un peso mayor recibe más solicitudes), **Fallos máx.** y **Tiempo de fallo**, **Respaldo** (solo recibe solicitudes cuando los demás servidores no están disponibles) e **Inactivo** (no recibe solicitudes). El respaldo se rechaza con hash de IP, hash y aleatorio.

Los servidores se retiran tras solicitudes fallidas (fallos máx. dentro del tiempo de fallo) y vuelven pasado el tiempo de fallo. NPMpro no envía comprobaciones de estado.

Cada servidor usa el esquema y la ruta del host. No se pueden añadir servidores con el esquema `path` o `empty`, ni con un host de reenvío que empiece por `cu_` o contenga una variable (`$`). Mientras el almacenamiento en búfer de solicitudes está desactivado (**Desactivar el búfer de solicitudes**), el cuerpo de una solicitud no se puede reintentar en otro servidor. Un upstream `cu_` propio sigue siendo posible para configuraciones avanzadas (ver Load balancing en la wiki).

### TLS

- **Certificado TLS**: Ninguno, Solicitar un certificado nuevo, o uno existente. Las opciones de abajo necesitan un certificado.
- **Certificado mTLS**: una autoridad de certificación de clientes. **Hacer mTLS opcional** deja entrar a los visitantes sin certificado. **mTLS omite Auth Request** deja que los visitantes con un certificado válido se salten el Auth Request.
- **Forzar HTTPS** redirige HTTP a HTTPS. **Soporte de HTTP/3** permite HTTP/3 (QUIC).
- **HSTS habilitado (2 años)**: necesita Forzar HTTPS. **HSTS subdominios + preload** necesita HSTS.
- Para un certificado nuevo: **Reutilizar clave (no recomendado)** y **Usar Desafío DNS**, con proveedor, credencial y segundos de propagación.

### Páginas

**Modo de mantenimiento** muestra la página de mantenimiento (503) a todos los visitantes de este host, salvo a las comprobaciones de Let's Encrypt; desactívalo para recuperar el sitio. **Página no encontrada** (404), **Error del upstream** (502, 503, 504) y **Mantenimiento** (503) eligen lo que ven los visitantes: **Ajuste global** (la página de Configuración, Páginas de destino), la versión de NPMpro de esa página (**Página de error 404**, **Página «Sitio no disponible»**, **Página de mantenimiento**), una **Página personalizada** solo para este host (pega o sube un archivo HTML) o la respuesta propia del sitio. «El error propio del upstream» deja tal cual los errores JSON de una API. Un 401 o 403 del propio upstream siempre pasa.

### Avanzado

Configuración de nginx propia para todo el host (bloque server) y para la ubicación principal `location /`. Solo los administradores pueden cambiarla.

### Límite de tasa

En la pestaña **Avanzado**. La tarjeta **Límite de tasa** empieza cerrada y muestra un resumen: **Desactivado**, o **Activado** con la tasa y la ráfaga, el estado y **simulación**. El interruptor de su título activa el límite (cada IP de cliente tiene su propio límite y las solicitudes por encima reciben un error) y abre la tarjeta. El límite está desactivado hasta que lo active.

- **Preajuste**: Estricto, Normal, Flexible o API rellenan la tasa, la ráfaga y el tratamiento de las solicitudes en exceso. Cambiar un valor a mano pasa el preajuste a Personalizado.
- **Tasa**: cuántas solicitudes por segundo o por minuto puede enviar un cliente.
- **Ráfaga**: solicitudes adicionales por encima de la tasa que un cliente puede enviar de golpe (de 0 a 10000). Las solicitudes más allá de la ráfaga se rechazan.
- **Preajuste**, **Tasa** y **Ráfaga** van primero. **Más opciones** contiene el resto y muestra en su línea lo que contiene; se abre solo cuando uno de sus valores no es el predeterminado (el preajuste **API** fija **Retardo después de**) y cuando se rechaza un guardado por culpa de uno de ellos.
- **Solicitudes en exceso**: qué ocurre con las solicitudes dentro de la ráfaga. **Atender de inmediato** las atiende al instante. **Retrasar todas** frena cada solicitud por encima de la tasa hasta la tasa. **Retardo después de** atiende de inmediato las primeras N solicitudes por encima de la tasa y frena las siguientes; N es el número del retardo, de 1 a la ráfaga menos 1.
- **Estado**: las solicitudes rechazadas reciben 429 Too Many Requests o 503 Service Unavailable. Con 503 los visitantes ven la página de error del upstream del host cuando hay una.
- **Exclusiones**: direcciones IP o rangos CIDR (uno por línea, como máximo 100) que nunca se limitan.
- **Limitar también las direcciones privadas**: desactivado por defecto, así que las direcciones privadas y locales nunca se limitan, como las reglas por país.
- **Solo contar y registrar** (simulación): cuenta y registra pero no rechaza nada, para probar primero un límite. Las líneas de simulación nunca provocan un bloqueo de CrowdSec.

Detrás de otro proxy, configure primero las **IP de proxy de confianza** (Ajustes, Red). De lo contrario todos los visitantes comparten la dirección del proxy y un solo límite los afecta a todos.

Cada ubicación personalizada tiene una opción **Límite**: **Límite del host**, **Límite propio** (su propia tasa, ráfaga y el resto) o **Sin límite**. Active primero el límite del host para fijar el de una ubicación. En **Límite propio**, **Solicitudes en exceso** está en **Más opciones**.

CrowdSec puede bloquear a los clientes que alcanzan un límite una y otra vez (escenario nginx-req-limit-exceeded): añada el registro de errores de nginx a su acquisition. Más en la wiki: Rate limiting y CrowdSec.
