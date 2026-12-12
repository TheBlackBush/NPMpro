## ¿Qué es un Host de Redirección?

Un Host de Redirección envía a los visitantes de un dominio a otra dirección. Úsalo cuando un sitio cambia de dominio y los enlaces antiguos deben seguir funcionando, o para enviar `www` al nombre principal.

Usa **Clonar** en el menú del host para copiar un host en una nueva ventana de alta. La copia empieza sin los nombres de dominio, porque un dominio solo puede pertenecer a un host habilitado.

### Detalles

- **Nombres de Dominio**: los nombres que se redirigen. Obligatorio. Los comodines solo se permiten para un certificado nuevo con el desafío DNS. El campo sugiere los dominios de tus credenciales DNS y los nombres ya en uso. Se puede escribir cualquier otro nombre.
- **Descripción**: opcional, una línea (hasta 255 caracteres) que dice para qué sirve el host. Se muestra bajo los nombres de dominio en la lista y la búsqueda la encuentra.
- **Esquema**: el esquema del destino. «mantener (igual que la solicitud)» es el valor por defecto y conserva `http` o `https` de la visita. O elige `http` o `https`.
- **Dominio de Reenvío**: el dominio al que se envía a los visitantes, por ejemplo `example.com`. Obligatorio.
- **Código HTTP**: el código de respuesta. Por defecto 301 Moved permanently. Otras opciones: 302 Moved temporarily, 303 See other, 307 Temporary redirect y 308 Permanent redirect. Usa 301 o 308 cuando el cambio es definitivo; los navegadores y los buscadores lo recuerdan.
- **Grupo**: una etiqueta libre que mantiene ordenadas las listas largas. Elige una en uso o escribe un nombre nuevo.
- **Etiquetas**: hasta 10 etiquetas, por ejemplo "Producción" o "laboratorio casero". Se escribe una etiqueta y se confirma con Intro; se sugieren las etiquetas ya usadas en cualquier host. Un clic en una etiqueta de la lista muestra solo los hosts que la tienen.
- **Preservar Ruta** (desactivado por defecto): añade la ruta y la consulta originales al destino. Con ella, `old.example/a?b=1` va a `new.example/a?b=1`. Sin ella, cada visitante llega al inicio del destino.

### DNS

- **En la pestaña Detalles**: una línea **DNS** resume los nombres: cuántos llegan a esta instancia, apuntan a otro sitio o no tienen dirección, y cuántos aún no se han comprobado. **Abrir la pestaña DNS** lleva a la pestaña.
- **Pestaña DNS**: una fila por nombre de dominio con su estado (un icono y una palabra) y, si el host lo tiene, el registro que NPMpro mantiene para él. Un host nuevo debe guardarse antes de poder comprobar sus nombres.
- **Comprobar de nuevo**: vuelve a leer el DNS de los nombres y muestra cuándo se comprobaron por última vez. La comprobación solo lee; no cambia nada.
- **Crear registro**: los usuarios que pueden gestionar registros DNS pueden marcar un nombre. Al guardar se crea su registro en el proveedor de DNS, y la fila indica qué se creará. Si NPMpro no puede confirmar que este servidor responde, confirmas tú que los puertos 80 y 443 llegan a él.
- **Menú de la fila** (los tres puntos): **Adoptar y actualizar**, **Dejar como está** y **Eliminar de nuevo en el proveedor**, según lo que se aplique al registro del nombre.
- **Nombres que este host ya no tiene**: registros de nombres que se quitaron del host, con las mismas acciones.

NPMpro comprueba los nombres del host en segundo plano tras un guardado cuando el host es nuevo, sus nombres cambiaron o sus registros DNS cambiaron (un nombre marcado, desmarcado o convertido); la lista y esta pestaña muestran el resultado cuando está listo. Cualquier otro guardado no vuelve a comprobar.

Un nombre cubierto por un comodín (por ejemplo `*.example.com`) puede usar el comodín o tener su propio registro. En un host nuevo elige **Usar el comodín** (el valor por defecto: no se crea nada) o **Registro propio**. En un host guardado, **Convertir en registro propio** crea al guardar el registro propio del nombre; el comodín se mantiene. **Convertir en comodín** elimina al guardar el registro propio que creó NPMpro, de modo que el comodín vuelve a responder; un registro adoptado nunca se elimina, así que no tiene Convertir en comodín. Cuando un nombre ya tiene otro registro, **Convertir en registro propio** lo asume en el mismo guardado y escribe la dirección de este servidor. Cuando el nombre tiene varios valores o un CNAME, elimínalos primero en el proveedor. **Deshacer** revierte una conversión antes de guardar.

No cambia nada en el proveedor a menos que se marque un nombre.

### TLS

- **Certificado TLS**: Ninguno, Solicitar un certificado nuevo, o uno existente. Las opciones de abajo necesitan un certificado.
- **Certificado mTLS**: una autoridad de certificación de clientes. **Hacer mTLS opcional** deja entrar a los visitantes sin certificado de cliente.
- **Forzar HTTPS**: redirige primero HTTP a HTTPS.
- **Soporte de HTTP/3**: permite HTTP/3 (QUIC).
- **HSTS habilitado (2 años)**: necesita Forzar HTTPS. **HSTS subdominios + preload** necesita HSTS.
- Para un certificado nuevo: **Reutilizar clave (no recomendado)** y **Usar Desafío DNS**, con proveedor, credencial y segundos de propagación.

Todas las opciones TLS están desactivadas por defecto.

### Avanzado

Configuración de nginx propia añadida dentro del bloque server del host. Solo los administradores pueden cambiarla; los demás usuarios la ven en solo lectura.

### Límite de tasa

En la pestaña **Avanzado**. La tarjeta **Límite de tasa** empieza cerrada y muestra un resumen: **Desactivado**, o **Activado** con la tasa y la ráfaga, el estado y **simulación**. El interruptor de su título activa el límite (cada IP de cliente tiene su propio límite y las solicitudes por encima reciben un error) y abre la tarjeta. Está desactivado hasta que lo active.

- **Tasa** y **Ráfaga**: cuántas solicitudes por segundo o por minuto puede enviar un cliente y cuántas adicionales puede enviar de golpe. **Preajuste** rellena valores habituales.
- **Solicitudes en exceso**: **Atender de inmediato**, **Retrasar todas** (frena cada solicitud por encima de la tasa hasta la tasa) o **Retardo después de** (las primeras N solicitudes por encima de la tasa se atienden de inmediato y las siguientes se frenan; N es el número del retardo, de 1 a la ráfaga menos 1). Las solicitudes más allá de la ráfaga se rechazan.
- **Estado**: las solicitudes rechazadas reciben 429 Too Many Requests o 503 Service Unavailable.
- Las **Exclusiones** nunca se limitan; las direcciones privadas solo si marca **Limitar también las direcciones privadas**.
- **Solo contar y registrar** cuenta y registra pero no rechaza nada, y nunca provoca un bloqueo de CrowdSec.

**Solicitudes en exceso**, **Estado**, **Solo contar y registrar**, **Exclusiones** y **Limitar también las direcciones privadas** están en **Más opciones**.

Detrás de otro proxy, configure primero las **IP de proxy de confianza** (Ajustes, Red), o todos los visitantes comparten la dirección del proxy. Más en la wiki: Rate limiting y CrowdSec.
