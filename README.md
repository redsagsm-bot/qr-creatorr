# Generador de códigos QR

Sitio público en español (México) para crear códigos QR gratis. Todo el código se genera en el navegador del visitante: no hay base de datos ni se guardan datos ni logos.

## Tipos
URL / texto, WhatsApp (número + mensaje), WiFi (SSID, contraseña, cifrado, red oculta), contacto (vCard 3.0), correo, SMS, teléfono y ubicación (`geo:`).

## Personalización
Colores del código y del fondo, forma de los puntos y de las esquinas, tamaño de descarga (512 a 4096 px), nivel de corrección de errores, margen y logo central (con logo se usa corrección H).

Descargas: PNG y SVG. También se puede copiar la imagen al portapapeles.

## Desarrollo
Requiere Node 22 o superior. Sin dependencias.

```bash
npm start        # http://localhost:3000 (usa PORT si está definido)
npm test
```

## Librería
`public/vendor/qr-code-styling.js`: qr-code-styling 1.9.2 (MIT), incluida localmente, sin CDN. Ver `public/vendor/qr-code-styling.LICENSE.txt`.

## Despliegue
Railway detecta Node y ejecuta `npm start`. La URL pública para canonical, Open Graph, robots y sitemap sale de `PUBLIC_URL` o de `RAILWAY_PUBLIC_DOMAIN`.
