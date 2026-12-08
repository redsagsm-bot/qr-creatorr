# Generador de códigos QR

Sitio público en español (México) para crear códigos QR gratis. Los códigos QR estáticos se generan en el navegador del visitante. Además hay cuentas, un panel para guardar QR, códigos QR dinámicos con estadísticas (plan Pro) y suscripciones con Stripe.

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


## Cuentas, panel y plan Pro

- SQLite en `DATA_DIR` (en Railway: volumen montado en `/data`).
- Cuentas con correo y contraseña (scrypt), sesión en cookie `HttpOnly`, CSRF (cookie firmada + cabecera `X-CSRF-Token`), límite de intentos de login y registro.
- QR dinámicos: `/r/<code>` redirige (302) al destino editable. Escaneos: día, país/ciudad (ipwho.is), dispositivo y sistema; la IP solo se usa como hash diario.
- Stripe Billing: producto **Generador QR Pro** y precios MXN mensual/anual (lookup keys `generador_qr_pro_mensual_mxn`, `generador_qr_pro_anual_mxn`). Al arrancar, si existe `STRIPE_SECRET_KEY`, el servidor busca o crea producto, precios, su propio webhook (`/api/stripe/webhook`) y una configuración propia del portal; guarda los ids y el secreto del webhook en la BD (volumen).
- Variables: `STRIPE_SECRET_KEY`, `STRIPE_PRICE_PRO_MONTHLY`, `STRIPE_PRICE_PRO_ANNUAL`, `STRIPE_WEBHOOK_SECRET` (opcional), `PRO_MONTHLY_CENTAVOS` (9900), `PRO_ANNUAL_CENTAVOS` (99000), `FREE_DYNAMIC_LIMIT` (0), `SMTP_HOST/PORT/USER/PASS/FROM` (recuperación de contraseña; sin SMTP se oculta), `SESSION_SECRET`, `DATA_DIR`.
- Administración: `node scripts/admin.js grant-pro|revoke-pro|delete-user <correo>`, `list`, `stripe-info`.
