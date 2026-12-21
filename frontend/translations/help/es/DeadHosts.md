## ¿Qué es un Host 404?

Un Host 404 es simplemente una configuración de host que muestra una página 404.

Esto puede ser útil cuando tu dominio está listado en los motores de búsqueda y deseas
proporcionar una página de error más agradable o específicamente para indicar a los indexadores de búsqueda que
las páginas del dominio ya no existen.

Otro beneficio de tener este host es rastrear los registros de visitas a él y
ver los referentes.

Una **Descripción** opcional (una línea) dice para qué sirve el host; se muestra bajo los nombres de dominio en la lista. Las **Etiquetas** (hasta 10) identifican el host; se hace clic en una de ellas en la lista para filtrar por ella.

**Página** (404) elige lo que ven los visitantes: **Ajuste global** (la página 404 de Configuración, Páginas de destino), la **Página de error 404** o una **Página personalizada** solo para este host (pega o sube un archivo HTML).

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

### Límite de tasa

En la pestaña **Avanzado**. La tarjeta **Límite de tasa** empieza cerrada y muestra un resumen: **Desactivado**, o **Activado** con la tasa y la ráfaga, el estado y **simulación**. El interruptor de su título activa el límite (cada IP de cliente tiene su propio límite y las solicitudes por encima reciben un error) y abre la tarjeta. Está desactivado hasta que lo active.

- **Tasa** y **Ráfaga**: cuántas solicitudes por segundo o por minuto puede enviar un cliente y cuántas adicionales puede enviar de golpe. **Preajuste** rellena valores habituales.
- **Solicitudes en exceso**: **Atender de inmediato**, **Retrasar todas** (frena cada solicitud por encima de la tasa hasta la tasa) o **Retardo después de** (las primeras N solicitudes por encima de la tasa se atienden de inmediato y las siguientes se frenan; N es el número del retardo, de 1 a la ráfaga menos 1). Las solicitudes más allá de la ráfaga se rechazan.
- **Estado**: las solicitudes rechazadas reciben 429 Too Many Requests o 503 Service Unavailable.
- Las **Exclusiones** nunca se limitan; las direcciones privadas solo si marca **Limitar también las direcciones privadas**.
- **Solo contar y registrar** cuenta y registra pero no rechaza nada, y nunca provoca un bloqueo de CrowdSec.

**Solicitudes en exceso**, **Estado**, **Solo contar y registrar**, **Exclusiones** y **Limitar también las direcciones privadas** están en **Más opciones**.

Detrás de otro proxy, configure primero las **IP de proxy de confianza** (Ajustes, Red), o todos los visitantes comparten la dirección del proxy. Más en la wiki: Rate limiting y CrowdSec.
