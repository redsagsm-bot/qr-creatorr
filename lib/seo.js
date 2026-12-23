'use strict';
// SEO: contenido, metadatos y datos estructurados de la página de inicio y de las páginas por tipo de QR.
// Todas se sirven con public/index.html (el mismo generador); aquí solo cambia el texto y el tipo preseleccionado.
const FREE = require('./free');

const BRAND = 'Generador QR';
const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

// En las respuestas, {{free}} se reemplaza por el límite gratis real (FREE_QR_LIMIT).
const fillText = (s) => String(s).replace(/\{\{free\}\}/g, String(FREE.freeLimit()));
const fillHtml = (s) => esc(s).replace(/\{\{free\}\}/g, '<span data-free-limit>' + FREE.freeLimit() + '</span>');

const COMMON_STATIC_VS_DYNAMIC = ['¿Qué diferencia hay entre un QR estático y uno dinámico?', 'El QR estático guarda la información dentro del dibujo: nunca caduca, pero si quieres cambiarla tienes que imprimir otro código. El QR dinámico (plan Pro) apunta a un enlace corto de este sitio y tú cambias el destino cuando quieras sin reimprimir, además de ver cuántas veces lo escanean.'];

const HOME = {
  path: '/',
  type: 'url',
  title: 'Generador de códigos QR gratis | Crear código QR en español',
  description: 'Crea códigos QR gratis para URL, WhatsApp, WiFi, contacto, correo, SMS y ubicación. Elige colores y logo, y descarga en PNG o SVG. Tus primeros {{free}} códigos, gratis.',
  ogTitle: 'Generador de códigos QR gratis: crea tu código QR en segundos',
  ogDescription: 'Crea y personaliza códigos QR en segundos. Tus primeros {{free}} códigos son gratis, sin registro. Descarga en PNG o SVG.',
  h1: 'Generador de códigos QR gratis',
  lead: 'Crea códigos QR para tu sitio web, WhatsApp, WiFi, contacto, correo, SMS y ubicación. Personalízalos con tus colores y tu logo, y descárgalos en PNG o SVG.',
  appDescription: 'Generador de códigos QR gratis para URL, WhatsApp, WiFi, vCard, correo, SMS, teléfono y ubicación, con personalización de colores, formas y logo.',
  howTitle: 'Cómo crear un código QR en 3 pasos',
  how: [
    ['Elige el tipo de código', 'Selecciona si quieres enlazar una página web, abrir un chat de WhatsApp, compartir tu WiFi, guardar un contacto, enviar un correo o SMS, o marcar una ubicación.'],
    ['Escribe los datos y personaliza', 'Llena el formulario y ve la vista previa al instante. Cambia los colores, la forma de los puntos y agrega tu logo en el centro si quieres.'],
    ['Descarga y prueba', 'Baja tu código en PNG (redes y documentos) o SVG (imprenta). Escanéalo con tu celular antes de imprimir para confirmar que lleva al lugar correcto.'],
  ],
  usesTitle: 'Un código QR para cada uso',
  uses: [
    ['URL o texto', 'Lleva a tu página, menú digital, redes sociales o muestra un mensaje.', '/qr-para-link'],
    ['WhatsApp', 'Abre un chat contigo con un mensaje listo para enviar.', '/qr-whatsapp'],
    ['WiFi', 'Tus invitados se conectan sin escribir la contraseña.', '/qr-wifi'],
    ['Contacto (vCard)', 'Guarda tu nombre, teléfono y correo en la agenda con un escaneo.', '/qr-tarjeta-contacto'],
    ['Correo, SMS y teléfono', 'Prepara un correo o SMS, o inicia una llamada.', null],
    ['Ubicación', 'Abre un punto en el mapa con latitud y longitud.', '/qr-ubicacion'],
  ],
  tipsTitle: 'Consejos para que tu código QR se escanee bien',
  tips: [
    'Usa mucho contraste: código oscuro sobre fondo claro. Evita colores parecidos entre sí o fondos con imágenes.',
    'Respeta el margen blanco alrededor del código; sin él algunas cámaras no lo detectan.',
    'Imprímelo de al menos 2 × 2 cm. Para carteles o mantas, usa SVG y hazlo más grande.',
    'Si pones logo, que sea sencillo y pequeño: así el código conserva su lectura (usamos corrección de errores alta).',
    'Pruébalo siempre con tu celular, y con otro modelo si puedes, antes de imprimir cientos de copias.',
  ],
  faq: [
    ['¿Es gratis generar códigos QR?', 'Sí, tus primeros {{free}} códigos QR son gratis y sin registro. Si necesitas más, suscríbete al plan Pro (mensual, trimestral o anual) y genera códigos sin límite.'],
    ['¿Necesito registrarme para crear un código QR?', 'No para tus primeros {{free}} códigos. Solo necesitas una cuenta si quieres más códigos, QR dinámicos, estadísticas o guardar tus códigos en un panel.'],
    ['¿Se guardan los datos que escribo?', 'No. El código QR se genera en tu navegador; lo que escribes y el logo que subes nunca se envían a nuestros servidores. Solo contamos cuántos códigos descargas, sin ver su contenido.'],
    ['¿Los códigos QR caducan?', 'No. Los códigos estáticos guardan la información dentro del dibujo, así que funcionan siempre y no dependen de un servicio externo.'],
    ['¿Puedo poner mi logo en el centro?', 'Sí. Al subir un logo usamos el nivel de corrección de errores alto (H) para que el código se siga leyendo. Usa un logo sencillo y no demasiado grande.'],
    ['¿Qué formato conviene, PNG o SVG?', 'PNG sirve para redes sociales, presentaciones y documentos. SVG es vectorial: se puede agrandar sin perder calidad, ideal para imprenta, lonas y diseño.'],
    ['¿Cómo hago un QR de WhatsApp?', 'Elige la pestaña WhatsApp, escribe tu número con lada (10 dígitos en México) y, si quieres, un mensaje. Al escanearlo se abre el chat. Más detalles en nuestra página de QR para WhatsApp.'],
    COMMON_STATIC_VS_DYNAMIC,
  ],
};

const LANDINGS = [
  {
    path: '/qr-whatsapp',
    type: 'whatsapp',
    name: 'QR para WhatsApp',
    title: 'QR de WhatsApp gratis: crea tu código QR de chat | Generador QR',
    description: 'Crea un código QR de WhatsApp gratis: al escanearlo se abre un chat contigo con tu mensaje listo. Con lada de México, tus colores y logo. Descarga en PNG o SVG.',
    ogTitle: 'Código QR de WhatsApp gratis',
    ogDescription: 'Genera un QR que abre un chat de WhatsApp contigo con el mensaje ya escrito. Gratis, en PNG o SVG.',
    h1: 'Código QR de WhatsApp gratis',
    lead: 'Haz que tus clientes te escriban con un solo escaneo. Pon tu número, un mensaje opcional y descarga tu código QR de WhatsApp listo para imprimir o compartir.',
    appDescription: 'Generador de códigos QR de WhatsApp: abre un chat con tu número y un mensaje predefinido al escanear.',
    howTitle: 'Cómo crear un QR de WhatsApp',
    how: [
      ['Escribe tu número', 'En el generador de arriba ya está seleccionada la pestaña WhatsApp. Escribe tu número con lada; si pones 10 dígitos agregamos el 52 de México automáticamente.'],
      ['Agrega un mensaje (opcional)', 'Por ejemplo "Hola, quiero cotizar un pedido". Quien escanee verá el chat con ese texto ya escrito y solo tendrá que enviarlo.'],
      ['Descarga y colócalo', 'Baja el PNG o el SVG, pruébalo con tu celular y pégalo en tu mostrador, flyers, tarjetas, empaques o redes sociales.'],
    ],
    usesTitle: 'Dónde usar un QR de WhatsApp',
    uses: [
      ['Negocios y mostrador', 'Recibe pedidos, citas o cotizaciones sin que el cliente tenga que guardar tu número.'],
      ['Flyers y publicidad impresa', 'Convierte un volante o cartel en un canal directo de atención.'],
      ['Empaques y tarjetas', 'Ofrece soporte o seguimiento de compra desde el producto mismo.'],
      ['Redes sociales y sitio web', 'Comparte la imagen del código para que te escriban desde otra pantalla.'],
    ],
    tipsTitle: 'Consejos para tu QR de WhatsApp',
    tips: [
      'Usa un número que atiendas de verdad; si el número cambia, tendrás que imprimir otro código.',
      'Mantén el mensaje corto y claro; ayuda a identificar de dónde viene cada cliente (por ejemplo, "Vengo del flyer de diciembre").',
      'Si usas WhatsApp Business, el código abre el mismo chat y puedes responder con tus mensajes rápidos.',
    ],
    faq: [
      ['¿Cómo hago un código QR de WhatsApp?', 'Escribe tu número con lada y, si quieres, un mensaje en el generador de esta página, y descarga el código. Al escanearlo se abre un chat con tu número.'],
      ['¿Qué número debo escribir?', 'Tu número con código de país. Si escribes 10 dígitos, agregamos el 52 de México. Para otros países escribe el número completo con su código.'],
      ['¿El QR de WhatsApp funciona con WhatsApp Business?', 'Sí. Abre el chat con el número que indiques, sea de WhatsApp o de WhatsApp Business.'],
      ['¿Puedo cambiar el número o el mensaje después de imprimir?', 'No en un QR estático, porque la información va dentro del código. Con un QR dinámico (plan Pro) el código apunta a un enlace corto y tú puedes cambiar el destino cuando quieras.'],
      ['¿El cliente tiene que guardar mi número?', 'No. Al escanear se abre el chat directo. Guardar el contacto es opcional y lo decide quien escribe.'],
      ['¿Puedo usar un mensaje distinto en cada anuncio?', 'Sí. Genera un código por material, cada uno con un texto como “Vengo del aparador” o “Vengo del flyer”. Así identificas el origen del chat.'],
      ['¿Es gratis?', 'Sí, tus primeros {{free}} códigos son gratis y sin registro. Para generar más, elige el plan Pro.'],
    ],
    articleTitle: 'Cómo funciona un QR de WhatsApp en un negocio',
    article: [
      'El código no envía el mensaje por ti: abre WhatsApp con el número y el texto ya cargados. La persona todavía pulsa enviar. Por eso el mensaje inicial debe ser corto y fácil de reconocer, tanto para el cliente como para quien atiende.',
      'Si el número cambia, el QR estático sigue abriendo el chat anterior. Antes de imprimir cientos de flyers, confirma que esa línea va a seguir activa. En mostrador, coloca el código donde se pueda escanear sin tapar al cajero, y escribe “Escríbenos por WhatsApp” junto al dibujo.',
    ],
    examplesTitle: 'Ejemplos de mensaje inicial',
    examples: [
      ['Pedidos', '“Hola, quiero hacer un pedido para recoger.”'],
      ['Citas', '“Hola, quiero agendar una cita esta semana.”'],
      ['Origen del anuncio', '“Hola, vi el código de la vitrina y quiero informes.”'],
    ],
    guide: ['/guias/whatsapp-ventas', 'Guía: QR para WhatsApp y ventas'],
  },
  {
    path: '/qr-wifi',
    type: 'wifi',
    name: 'QR para WiFi',
    title: 'QR para WiFi: comparte tu red sin dar la clave | Generador QR',
    description: 'Crea un código QR de WiFi gratis: tus invitados o clientes escanean y se conectan sin escribir la contraseña. Soporta WPA/WPA2/WPA3, WEP y redes ocultas. PNG o SVG.',
    ogTitle: 'Código QR para WiFi gratis',
    ogDescription: 'Genera un QR para que tus invitados se conecten a tu red WiFi con un escaneo, sin escribir la contraseña.',
    h1: 'Código QR para compartir tu WiFi',
    lead: 'Deja de dictar la contraseña. Escribe el nombre y la clave de tu red, descarga el código y quien lo escanee se conecta con un toque.',
    appDescription: 'Generador de códigos QR de WiFi: conecta a tus invitados a tu red escaneando un código, sin escribir la contraseña.',
    howTitle: 'Cómo crear un QR de WiFi',
    how: [
      ['Escribe los datos de tu red', 'En la pestaña WiFi ya seleccionada, escribe el nombre de la red (SSID) y la contraseña exactamente como aparecen en tu módem.'],
      ['Elige el tipo de seguridad', 'La mayoría de las redes usan WPA/WPA2/WPA3. Marca "red oculta" si tu WiFi no aparece en la lista, o elige "sin contraseña" si es abierta.'],
      ['Descarga, imprime y pega', 'Pon el código en un cuadro, en la sala de espera, en la mesa o en tu Airbnb. Pruébalo con tu celular antes.'],
    ],
    usesTitle: 'Dónde usar un QR de WiFi',
    uses: [
      ['Casa y visitas', 'Pega el código en el refri o en un cuadro para que tus invitados se conecten solos.'],
      ['Restaurantes y cafeterías', 'Ofrece WiFi a tus clientes sin interrumpir al personal para dar la clave.'],
      ['Oficinas y salas de juntas', 'Facilita el acceso a visitantes sin compartir la clave en voz alta.'],
      ['Rentas vacacionales y hoteles', 'Incluye el código en la guía de bienvenida de tus huéspedes.'],
    ],
    tipsTitle: 'Consejos para tu QR de WiFi',
    tips: [
      'Revisa mayúsculas, minúsculas y símbolos de la contraseña: el código copia lo que escribas.',
      'Si cambias la contraseña de tu red, tendrás que generar y reemplazar el código.',
      'Considera una red de invitados aparte para no exponer tu red principal.',
      'Colócalo donde se vea bien y con buena luz; a un lado del código escribe el nombre de la red por si alguien no puede escanear.',
    ],
    faq: [
      ['¿Cómo hago un código QR para mi WiFi?', 'Escribe el nombre de tu red, la contraseña y el tipo de seguridad en el generador de esta página y descarga el código. Al escanearlo, el celular ofrece conectarse a la red.'],
      ['¿Funciona en iPhone y en Android?', 'Sí. La cámara de iPhone (iOS 11 o posterior) y de la mayoría de los Android recientes reconoce los códigos QR de WiFi y ofrece unirse a la red.'],
      ['¿Es seguro poner la contraseña en un QR?', 'Quien escanee el código obtiene acceso a la red, igual que si le dieras la contraseña. Tu información se genera en tu navegador y no la enviamos a nuestros servidores.'],
      ['¿Qué tipo de seguridad elijo?', 'Casi siempre WPA/WPA2/WPA3. Usa WEP solo si tu equipo es muy antiguo y "sin contraseña" si tu red es abierta.'],
      ['¿Debo usar la red principal del negocio?', 'No. Comparte una red de invitados. Así el código da internet sin abrir tus equipos de cobro, cámaras o archivos.'],
      ['¿Qué hago si cambio la contraseña?', 'Genera e imprime un código nuevo el mismo día y retira el anterior. El QR viejo guarda la clave antigua y dejará de conectar.'],
      ['¿Es gratis?', 'Sí, tus primeros {{free}} códigos son gratis y sin registro. Para generar más, elige el plan Pro.'],
    ],
    articleTitle: 'WiFi de invitados, no la red interna',
    article: [
      'Un QR de WiFi copia exactamente el nombre de la red, la clave y el tipo de seguridad. Un espacio de más o una mayúscula distinta hacen que el celular intente entrar y falle. Copia los datos desde la etiqueta del módem o desde la configuración, no de memoria.',
      'En un local, el código debe corresponder a la red de invitados. Escribe al lado el nombre de esa red por si alguien no puede escanear. Si el papel se moja, se tapa con otro código o cambias la clave, reemplázalo: un QR de WiFi no se “actualiza solo”.',
    ],
    examplesTitle: 'Ejemplos de uso en un local',
    examples: [
      ['Cafetería', 'Un marco en la barra con “WiFi de clientes” y el nombre de la red debajo.'],
      ['Consultorio', 'Un código en la sala de espera, lejos de la red con la que se manejan expedientes.'],
      ['Renta vacacional', 'El QR en la hoja de bienvenida, junto a la clave escrita por si falla la cámara.'],
    ],
    guide: ['/guias/wifi-negocios', 'Guía: QR para WiFi en negocios'],
  },
  {
    path: '/qr-menu-restaurante',
    type: 'url',
    name: 'QR para menú de restaurante',
    title: 'QR para menú de restaurante: menú digital gratis | Generador QR',
    description: 'Crea un código QR para el menú de tu restaurante, cafetería o bar: el cliente escanea y ve tu menú en su celular. Gratis, en PNG o SVG, con tus colores y logo.',
    ogTitle: 'Código QR para menú de restaurante',
    ogDescription: 'Genera el QR de tu menú digital para mesas, mostrador y redes. Gratis, en PNG o SVG, con tus colores y logo.',
    h1: 'Código QR para el menú de tu restaurante',
    lead: 'Sube tu menú a un enlace, conviértelo en código QR y pégalo en mesas, mostrador o ventana. Tus clientes lo ven en su celular, sin apps.',
    appDescription: 'Generador de códigos QR para menús de restaurante, cafetería o bar: enlaza tu menú digital con un escaneo.',
    howTitle: 'Cómo hacer el QR de tu menú digital',
    how: [
      ['Pon tu menú en un enlace', 'Sube tu menú en PDF o como página web a tu sitio, Google Drive, Canva o donde prefieras, y copia el enlace público.'],
      ['Pega el enlace en el generador', 'En la pestaña URL de arriba pega el enlace de tu menú. Personaliza los colores con los de tu negocio y agrega tu logo.'],
      ['Descarga e imprime', 'Usa SVG para imprenta o PNG para redes. Pruébalo con tu celular y colócalo en mesas, tent cards, menús impresos o vitrinas.'],
    ],
    usesTitle: 'Dónde poner el QR de tu menú',
    uses: [
      ['En las mesas', 'Tent cards, acrílicos o calcomanías: el cliente revisa el menú sin esperar uno impreso.'],
      ['En la entrada o ventana', 'Quien pasa por fuera puede ver tu carta y precios antes de entrar.'],
      ['En redes y delivery', 'Comparte la imagen del código en Instagram, Facebook o con tus pedidos a domicilio.'],
      ['En bolsas y empaques', 'Invita a pedir de nuevo con un acceso directo a tu menú.'],
    ],
    tipsTitle: 'Consejos para un QR de menú que funcione',
    tips: [
      'Haz que el menú se vea bien en celular: PDF ligero o página con letra grande.',
      'Imprime el código de al menos 3 × 3 cm y con buen contraste, aun con poca luz en el local.',
      'Si cambias precios o platillos seguido, usa un QR dinámico (plan Pro): cambias el enlace de destino sin reimprimir los códigos de las mesas.',
      'Agrega una frase cerca del código, como "Escanea para ver el menú", para que todos sepan qué hacer.',
    ],
    faq: [
      ['¿Cómo hago un código QR para el menú de mi restaurante?', 'Sube tu menú a un enlace (PDF o página web), pega el enlace en el generador de esta página y descarga el código. Al escanearlo, el cliente abre tu menú en el celular.'],
      ['¿Dónde puedo alojar mi menú digital?', 'Puedes usar tu propio sitio, Google Drive o Dropbox con enlace público, Canva u otro servicio que te dé una dirección web. Este generador crea el código QR; el menú lo alojas tú.'],
      ['¿Qué pasa si cambio mi menú o mis precios?', 'Si actualizas el archivo en el mismo enlace, el QR sigue funcionando. Si cambias de enlace, con un QR dinámico (plan Pro) actualizas el destino sin reimprimir.'],
      ['¿Qué tamaño debe tener el QR en la mesa?', 'Recomendamos al menos 3 × 3 cm con buen contraste y margen blanco alrededor. En lonas o ventanas hazlo más grande y usa el formato SVG.'],
      ['¿El menú tiene que verse bien con datos móviles?', 'Sí. Prueba el enlace fuera del WiFi del local. Un PDF pesado o una carpeta que pide permiso hace que el cliente abandone aunque el código se lea.'],
      ['¿Puedo usar el mismo QR para el menú y el WiFi?', 'No. Son destinos distintos. Pon dos códigos, cada uno con su leyenda, para que nadie se conecte a la red cuando quería ver precios.'],
      ['¿Es gratis?', 'Sí, tus primeros {{free}} códigos son gratis y sin registro. Para generar más o usar QR dinámicos, elige el plan Pro.'],
    ],
    articleTitle: 'El QR del menú solo vale si la carta abre bien',
    article: [
      'El código no guarda los platillos: guarda la dirección donde publicaste la carta. Esa página o PDF tiene que leerse en un teléfono, con precios visibles y sin pedir cuenta. Si cambias el contenido y conservas la misma URL, las mesas siguen sirviendo. Si cambias de enlace, hay que reimprimir o usar un QR dinámico.',
      'En el comedor, un tent card a la altura de la vista funciona mejor que un código diminuto en la orilla del mantel. Deja un menú impreso o una tablet de respaldo para quien no tiene batería o datos. El QR es un canal más, no el único.',
    ],
    examplesTitle: 'Ejemplos para un restaurante o cafetería',
    examples: [
      ['Mesa', 'Tent card de 3 × 3 cm con la frase “Escanea para ver el menú”.'],
      ['Entrada', 'Un código más grande en la ventana para quien todavía no se sienta.'],
      ['Para llevar', 'El mismo menú en la bolsa, para invitar a pedir de nuevo.'],
    ],
    guide: ['/guias/menus-restaurante', 'Guía: códigos QR en menús de restaurante'],
  },
  {
    path: '/qr-para-link',
    type: 'url',
    name: 'QR para link o página web',
    title: 'QR para link: convierte una URL en código QR gratis',
    description: 'Convierte un link o página web en código QR gratis: pega tu URL, elige colores y logo, y descarga en PNG o SVG. Sin marcas de agua. Ideal para redes, folletos y tarjetas.',
    ogTitle: 'Código QR para link o página web',
    ogDescription: 'Pega cualquier URL y descarga su código QR gratis en PNG o SVG, con tus colores y logo.',
    h1: 'Crea un código QR para cualquier link',
    lead: 'Pega la dirección de tu sitio, perfil de Instagram, formulario, catálogo o video y descarga su código QR en segundos.',
    appDescription: 'Generador de códigos QR para links y páginas web: convierte cualquier URL en un código descargable en PNG o SVG.',
    howTitle: 'Cómo convertir un link en código QR',
    how: [
      ['Copia el link', 'Abre la página que quieres compartir y copia su dirección completa, incluyendo https://.'],
      ['Pégalo en el generador', 'En la pestaña URL de arriba pega el enlace. Ajusta colores, forma de los puntos y logo para que combine con tu marca.'],
      ['Descarga y prueba', 'Baja el PNG o SVG, escanéalo con tu celular y confirma que abre la página correcta antes de imprimir.'],
    ],
    usesTitle: 'Para qué sirve un QR de link',
    uses: [
      ['Tarjetas de presentación', 'Lleva a tu sitio, portafolio o perfil de LinkedIn.'],
      ['Folletos y publicidad impresa', 'Conecta el papel con tu tienda en línea o formulario de contacto.'],
      ['Redes sociales', 'Comparte tu perfil de Instagram, TikTok, Facebook o YouTube.'],
      ['Eventos y presentaciones', 'Reparte materiales, encuestas o registros con un escaneo.'],
    ],
    tipsTitle: 'Consejos para tu QR de link',
    tips: [
      'Revisa que el enlace sea público y abra bien en un celular, sin pedir inicio de sesión.',
      'Usa direcciones cortas y estables; si el link cambia, el QR estático dejará de funcionar. Para destinos que cambian, usa un QR dinámico (plan Pro).',
      'No pongas el QR sobre fondos con imágenes ni con poco contraste.',
    ],
    faq: [
      ['¿Cómo convierto un link en código QR?', 'Pega la dirección en el generador de esta página, personaliza el diseño y descarga el código en PNG o SVG.'],
      ['¿El código QR de un link caduca?', 'No. El código estático guarda el enlace dentro del dibujo y funciona mientras la página de destino exista.'],
      ['¿Puedo cambiar el link después de imprimir el QR?', 'Con un QR estático no. Con un QR dinámico (plan Pro) el código apunta a un enlace corto y tú cambias el destino cuando quieras.'],
      ['¿Los códigos llevan marca de agua?', 'No. Tus códigos se descargan limpios, en PNG o SVG, con tus colores y tu logo.'],
      ['¿Debo incluir https:// en el enlace?', 'Sí. Pega la dirección completa. Un enlace incompleto puede abrir una búsqueda o una página distinta a la que querías compartir.'],
      ['¿Qué pasa si el enlace pide iniciar sesión?', 'Quien escanee se topará con esa pantalla. Para un folleto o una tarjeta, usa una URL pública que abra sin cuenta.'],
      ['¿Es gratis?', 'Sí, tus primeros {{free}} códigos son gratis y sin registro. Para generar más, elige el plan Pro.'],
    ],
    articleTitle: 'Un QR de enlace es tan estable como la URL que guarda',
    article: [
      'Este tipo de código sirve cuando el destino ya vive en internet: tu sitio, un formulario, un video, un perfil o un catálogo. El dibujo guarda esa dirección tal cual. Si la página se muda, se vuelve privada o caduca, el QR sigue “funcionando” pero lleva a un error.',
      'Prefiere enlaces cortos y permanentes. Una URL muy larga hace el código más denso y obliga a imprimirlo más grande. Antes de mandar a imprenta, abre el enlace en un celular con datos móviles y confirma que no pide usuario ni muestra un aviso de cookies que tape todo el contenido.',
    ],
    examplesTitle: 'Ejemplos de links que conviene convertir',
    examples: [
      ['Tarjeta', 'Tu portafolio o LinkedIn, para no dictar la dirección letra por letra.'],
      ['Evento', 'El formulario de registro o la agenda del día.'],
      ['Tienda', 'Una ficha de producto o la página de promociones vigentes.'],
    ],
    guide: ['/guias/seguridad-qr', 'Guía: seguridad al publicar y escanear códigos QR'],
  },
  {
    path: '/qr-tarjeta-contacto',
    type: 'vcard',
    name: 'QR de contacto (vCard)',
    title: 'QR de contacto vCard: tarjeta digital gratis | Generador QR',
    description: 'Crea un código QR de contacto vCard gratis: al escanearlo se guarda tu nombre, teléfono, correo y empresa en la agenda. Ideal para tarjetas de presentación. PNG o SVG.',
    ogTitle: 'Código QR de contacto (vCard) gratis',
    ogDescription: 'Genera un QR con tus datos de contacto para que te guarden en su agenda con un escaneo.',
    h1: 'Código QR de contacto (vCard)',
    lead: 'Convierte tu tarjeta de presentación en un código que guarda tu nombre, teléfono, correo y empresa en la agenda de quien lo escanee.',
    appDescription: 'Generador de códigos QR vCard: guarda un contacto completo en el celular al escanear.',
    howTitle: 'Cómo crear un QR de tarjeta de contacto',
    how: [
      ['Llena tus datos', 'En la pestaña Contacto ya seleccionada, escribe nombre, apellidos, teléfono y, si quieres, empresa, puesto, correo, sitio web y dirección.'],
      ['Personaliza el diseño', 'Usa los colores de tu marca. Entre más datos agregues, el código se ve más denso: no pongas más de lo necesario.'],
      ['Descarga y colócalo', 'Agrégalo a tu tarjeta impresa, firma de correo, presentación o gafete, y pruébalo con tu celular.'],
    ],
    usesTitle: 'Dónde usar un QR de contacto',
    uses: [
      ['Tarjetas de presentación', 'Quien escanee guarda tu contacto sin teclear nada.'],
      ['Ferias y eventos', 'Comparte tus datos con decenas de personas en minutos.'],
      ['Gafetes y presentaciones', 'Ponlo en una diapositiva final o en tu gafete.'],
      ['Firma de correo', 'Incluye la imagen para que te agenden desde la computadora o el celular.'],
    ],
    tipsTitle: 'Consejos para tu QR de contacto',
    tips: [
      'Incluye solo lo esencial: nombre, teléfono y correo bastan; un código con pocos datos se escanea más rápido.',
      'Escribe el teléfono con lada internacional, por ejemplo +52 55 1234 5678.',
      'Si cambias de teléfono o puesto, tendrás que generar un código nuevo.',
    ],
    faq: [
      ['¿Qué es un QR vCard?', 'Es un código QR que contiene una tarjeta de contacto en formato vCard. Al escanearlo, el celular ofrece guardar el contacto con todos sus datos.'],
      ['¿Qué datos puedo incluir?', 'Nombre, apellidos, empresa, puesto, teléfono celular y de trabajo, correo, sitio web y dirección. Solo necesitas escribir al menos un nombre o una empresa; el resto es opcional.'],
      ['¿Funciona en iPhone y Android?', 'Sí. Las cámaras de los celulares actuales reconocen el contacto y ofrecen agregarlo a la agenda.'],
      ['¿Mis datos se guardan en sus servidores?', 'No. El código se genera en tu navegador y la información de contacto no se envía a nuestros servidores.'],
      ['¿Por qué mi QR de contacto se ve tan denso?', 'Cada dato extra agrega módulos al dibujo. Si cuesta escanearlo, deja solo nombre, teléfono y correo, e imprime el código un poco más grande.'],
      ['¿El contacto se guarda solo?', 'El celular muestra la ficha y pide confirmar. Nadie queda en la agenda sin que la persona acepte.'],
      ['¿Es gratis?', 'Sí, tus primeros {{free}} códigos son gratis y sin registro. Para generar más, elige el plan Pro.'],
    ],
    articleTitle: 'Una vCard útil cabe en pocos campos',
    article: [
      'El QR de contacto no abre un chat ni una página: entrega una ficha para la agenda. Por eso conviene poner el nombre como quieres que te busquen, el teléfono con lada internacional y un correo que sí revisas. Empresa y puesto ayudan en ferias; la dirección completa casi nunca hace falta en una tarjeta.',
      'Si cambias de número, de correo o de empresa, el código impreso sigue entregando los datos viejos. Imprime una prueba, escanéala y confirma que el celular muestra el nombre correcto antes de mandar el tiraje de tarjetas o gafetes.',
    ],
    examplesTitle: 'Ejemplos de fichas que funcionan',
    examples: [
      ['Tarjeta personal', 'Nombre, celular y correo. El código queda ligero y se lee en papel pequeño.'],
      ['Stand en una feria', 'Nombre, empresa, puesto y WhatsApp, impreso grande en el gafete o en el mostrador.'],
      ['Firma de correo', 'La imagen del QR para quien lee el mensaje en la computadora y quiere agendarte en el celular.'],
    ],
    guide: ['/guias/impresion-y-errores', 'Guía: tamaños de impresión y corrección de errores'],
  },
  {
    path: '/qr-ubicacion',
    type: 'location',
    name: 'QR de ubicación',
    title: 'QR de ubicación: lleva a tu negocio en el mapa | Generador QR',
    description: 'Crea un código QR de ubicación gratis con latitud y longitud: al escanearlo se abre el punto en la app de mapas del celular. Ideal para tu negocio o evento. PNG o SVG.',
    ogTitle: 'Código QR de ubicación gratis',
    ogDescription: 'Genera un QR que abre un punto exacto en la app de mapas. Gratis, en PNG o SVG.',
    h1: 'Código QR de ubicación',
    lead: 'Comparte el punto exacto de tu negocio, evento o punto de encuentro. Quien escanee el código lo abre en la app de mapas de su celular.',
    appDescription: 'Generador de códigos QR de ubicación: abre unas coordenadas en la app de mapas del celular.',
    howTitle: 'Cómo crear un QR de ubicación',
    how: [
      ['Obtén las coordenadas', 'En Google Maps, mantén presionado el punto, copia la latitud y longitud (por ejemplo 19.4326, -99.1332).'],
      ['Pégalas en el generador', 'En la pestaña Ubicación ya seleccionada pega "latitud, longitud" en el primer campo o llena ambos campos.'],
      ['Descarga y prueba', 'Baja el código, escanéalo con tu celular y confirma que abre el lugar correcto.'],
    ],
    usesTitle: 'Dónde usar un QR de ubicación',
    uses: [
      ['Negocios y sucursales', 'Ayuda a que lleguen a tu local desde tarjetas, flyers o la vitrina.'],
      ['Eventos y bodas', 'Pon el código en las invitaciones para llegar al salón o a la ceremonia.'],
      ['Rentas y propiedades', 'Indica el punto de encuentro o entrada en tus letreros.'],
      ['Rutas y puntos de reunión', 'Marca un punto de encuentro en excursiones, ferias o campamentos.'],
    ],
    tipsTitle: 'Consejos para tu QR de ubicación',
    tips: [
      'Verifica las coordenadas en el mapa antes de generar el código; un punto desfasado confunde a tus clientes.',
      'Si prefieres enlazar una página de Google Maps con reseñas y horarios, usa la pestaña URL con el link de tu ficha.',
      'Agrega cerca del código la dirección escrita por si alguien no puede escanear.',
    ],
    faq: [
      ['¿Cómo hago un código QR de ubicación?', 'Obtén la latitud y longitud de tu lugar, pégalas en el generador de esta página y descarga el código. Al escanearlo se abre el punto en la app de mapas.'],
      ['¿Cómo saco la latitud y longitud?', 'En Google Maps mantén presionado el punto en el mapa o haz clic derecho en la computadora; aparecen las coordenadas y puedes copiarlas.'],
      ['¿Puedo enlazar mi ficha de Google Maps en lugar de coordenadas?', 'Sí. Copia el enlace de tu negocio en Google Maps y genera un código con la pestaña URL; así se abre tu ficha con fotos, horarios y reseñas.'],
      ['¿Funciona en iPhone y Android?', 'Sí. Al escanear, el celular abre las coordenadas en su aplicación de mapas.'],
      ['¿Qué formato de coordenadas debo pegar?', 'Usa latitud y longitud en decimal, por ejemplo 19.4326, -99.1332. El primer número es la latitud; el segundo, la longitud, con su signo.'],
      ['¿El QR de coordenadas muestra el nombre de mi negocio?', 'No. Abre el punto en el mapa. Si quieres fotos, horario y reseñas, usa el enlace de tu ficha con un QR de URL.'],
      ['¿Es gratis?', 'Sí, tus primeros {{free}} códigos son gratis y sin registro. Para generar más, elige el plan Pro.'],
    ],
    articleTitle: 'Coordenadas exactas o ficha del negocio: elige según el caso',
    article: [
      'Un QR de ubicación guarda un punto: latitud y longitud. Al escanearlo, el celular abre ese punto en la app de mapas. Es útil cuando la dirección escrita confunde, hay varias entradas o el lugar no tiene un número fácil de encontrar, como un salón de eventos o un punto de reunión.',
      'Si lo que quieres es que vean reseñas, fotos y horario, no uses coordenadas: copia el enlace de tu ficha de mapas y genera un QR de URL. En invitaciones y letreros, escribe también la dirección en texto. Así quien no pueda escanear igual puede llegar.',
    ],
    examplesTitle: 'Ejemplos de puntos que conviene marcar',
    examples: [
      ['Local con entrada trasera', 'El pin en la puerta correcta, no en el centro de la manzana.'],
      ['Boda o evento', 'El código en la invitación, más la dirección escrita debajo.'],
      ['Sucursal nueva', 'Un QR en el volante de apertura, verificado en el mapa antes de imprimir.'],
    ],
    guide: ['/guias/impresion-y-errores', 'Guía: tamaños de impresión y corrección de errores'],
  },
];

const PAGES = [HOME, ...LANDINGS];
const BY_PATH = new Map(PAGES.map((p) => [p.path, p]));

function metaSet(html, attr, key, content) {
  const re = new RegExp('<meta ' + attr + '="' + key + '" content="[^"]*">');
  return html.replace(re, () => '<meta ' + attr + '="' + key + '" content="' + esc(content) + '">');
}

function ldJson(obj) { return '<script type="application/ld+json">\n' + JSON.stringify(obj, null, 2).replace(/</g, '\\u003c') + '\n</script>'; }

function jsonLd(page, base) {
  const url = base + page.path;
  const app = {
    '@context': 'https://schema.org',
    '@type': 'WebApplication',
    name: page.path === '/' ? 'Generador de códigos QR' : page.name + ' | Generador QR',
    url,
    description: page.appDescription,
    applicationCategory: 'UtilitiesApplication',
    operatingSystem: 'Cualquier navegador',
    browserRequirements: 'Requiere JavaScript',
    inLanguage: 'es-MX',
    isAccessibleForFree: true,
    offers: { '@type': 'Offer', price: '0', priceCurrency: 'MXN' },
    publisher: { '@id': base + '/#organization' },
  };
  const faq = {
    '@context': 'https://schema.org',
    '@type': 'FAQPage',
    mainEntity: page.faq.map(([q, a]) => ({ '@type': 'Question', name: q, acceptedAnswer: { '@type': 'Answer', text: fillText(a) } })),
  };
  const out = [ldJson(app), ldJson(faq)];
  if (page.path === '/') {
    out.push(ldJson({
      '@context': 'https://schema.org',
      '@graph': [
        { '@type': 'Organization', '@id': base + '/#organization', name: BRAND, url: base + '/', logo: base + '/img/apple-touch-icon.png' },
        { '@type': 'WebSite', '@id': base + '/#website', name: BRAND, url: base + '/', inLanguage: 'es-MX', publisher: { '@id': base + '/#organization' } },
      ],
    }));
  } else {
    out.push(ldJson({
      '@context': 'https://schema.org',
      '@type': 'BreadcrumbList',
      itemListElement: [
        { '@type': 'ListItem', position: 1, name: 'Inicio', item: base + '/' },
        { '@type': 'ListItem', position: 2, name: page.name, item: url },
      ],
    }));
  }
  return out.join('\n');
}

function contentHtml(page) {
  const parts = [];
  parts.push('<section class="wrap how" aria-label="' + esc(page.howTitle) + '"><h2>' + esc(page.howTitle) + '</h2><ol class="steps">' +
    page.how.map(([t, d]) => '<li><strong>' + esc(t) + '</strong><span>' + esc(d) + '</span></li>').join('') + '</ol></section>');
  parts.push('<section class="wrap features" aria-label="' + esc(page.usesTitle) + '"><h2>' + esc(page.usesTitle) + '</h2><div class="cards">' +
    page.uses.map(([h, p, href]) => '<article><h3>' + (href ? '<a href="' + href + '">' + esc(h) + '</a>' : esc(h)) + '</h3><p>' + esc(p) + '</p></article>').join('') + '</div></section>');
  parts.push('<section class="wrap tips" aria-label="' + esc(page.tipsTitle) + '"><h2>' + esc(page.tipsTitle) + '</h2><ul>' +
    page.tips.map((t) => '<li>' + esc(t) + '</li>').join('') + '</ul></section>');
  if (page.article && page.article.length) {
    parts.push('<section class="wrap article-block" aria-label="' + esc(page.articleTitle || 'Más información') + '"><h2>' + esc(page.articleTitle || 'Más información') + '</h2>' +
      page.article.map((p) => '<p>' + esc(p) + '</p>').join('') + '</section>');
  }
  if (page.examples && page.examples.length) {
    parts.push('<section class="wrap features" aria-label="' + esc(page.examplesTitle || 'Ejemplos') + '"><h2>' + esc(page.examplesTitle || 'Ejemplos') + '</h2><div class="cards">' +
      page.examples.map(([h, p]) => '<article><h3>' + esc(h) + '</h3><p>' + esc(p) + '</p></article>').join('') + '</div></section>');
  }
  parts.push('<section id="faq" class="wrap faq"><h2>Preguntas frecuentes</h2>' +
    page.faq.map(([q, a]) => '<details><summary>' + esc(q) + '</summary><p>' + fillHtml(a) + '</p></details>').join('') + '</section>');
  const related = LANDINGS.filter((l) => l.path !== page.path);
  parts.push('<nav class="wrap related" aria-label="Más tipos de código QR"><h2>Más códigos QR que puedes crear</h2><ul class="chips">' +
    (page.path === '/' ? '' : '<li><a href="/">Generador de códigos QR gratis</a></li>') +
    related.map((l) => '<li><a href="' + l.path + '">' + esc(l.name) + '</a></li>').join('') +
    (page.guide ? '<li><a href="' + page.guide[0] + '">' + esc(page.guide[1]) + '</a></li>' : '<li><a href="/guias">Guías de códigos QR</a></li>') +
    '</ul></nav>');
  return parts.join('\n  ');
}

// Aplica el contenido SEO de la página `page` a public/index.html.
function render(html, page, base) {
  const desc = fillText(page.description);
  html = html.replace(/<title>[^<]*<\/title>/, () => '<title>' + esc(page.title) + '</title>');
  html = metaSet(html, 'name', 'description', desc);
  html = metaSet(html, 'property', 'og:title', page.ogTitle);
  html = metaSet(html, 'property', 'og:description', fillText(page.ogDescription));
  html = metaSet(html, 'name', 'twitter:title', page.ogTitle);
  html = metaSet(html, 'name', 'twitter:description', fillText(page.ogDescription));
  html = html.replace(/<!--seo:jsonld-->[\s\S]*?<!--\/seo:jsonld-->/, () => '<!--seo:jsonld-->\n' + jsonLd(page, base) + '\n<!--/seo:jsonld-->');
  html = html.replace(/<!--seo:hero-->[\s\S]*?<!--\/seo:hero-->/, () =>
    '<!--seo:hero-->\n  <section class="hero wrap">\n    <p class="hero-kicker">Se genera en tu navegador · PNG y SVG</p>\n    <h1>' + esc(page.h1) + '</h1>\n    <p>' + esc(page.lead) + '</p>\n' +
    '    <p class="hero-free"><strong>Tus primeros <span data-free-limit>' + FREE.freeLimit() + '</span> códigos son gratis</strong>, sin registro.<span data-web-only> Para más, elige un <a href="/precios">plan Pro</a>.</span></p>\n  </section>\n  <!--/seo:hero-->');
  html = html.replace(/<!--seo:content-->[\s\S]*?<!--\/seo:content-->/, () => '<!--seo:content-->\n  ' + contentHtml(page) + '\n  <!--/seo:content-->');
  html = html.replace('<body>', () => '<body data-qr-type="' + page.type + '">');
  return html;
}

module.exports = { PAGES, LANDINGS, HOME, BY_PATH, render, jsonLd, contentHtml };
