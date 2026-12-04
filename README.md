# Gamexdrive — Tienda web

Tienda de figuras de anime, peluches, Funko Pop y gift cards en Caracas. Pedidos por WhatsApp.
Web: https://gamexdrive.work/

## Archivos
- `index.html` — la web completa. Productos (`PRODUCTOS`) y configuración (`CONFIG`) al inicio del script.
- `clientes/` — fotos y videos de clientes; la web los muestra solos en la sección "Clientes".
- `img/` — logo, íconos, imagen para compartir (`og.jpg`) y **códigos QR** (`qr-gamexdrive.png`, `qr-tarjeta-gamexdrive.png`).
- `stats.html` — estadísticas privadas (visitas, de dónde llegan, pedidos, productos más vistos). Pide tu clave.
- `evento-inventario.html` — inventario y ventas del stand en eventos (celular, privado, sincronizado entre todos con la clave del admin). Para un evento nuevo cambia `EVENTO` al inicio del script.
- `worker-gamexdrive-api.js` — Cloudflare Worker (se publica aparte): tasa BCV propia, visitas y estadísticas.
- `herramientas/ofertas-del-mes.mjs` — muestra las ofertas del mes (`node herramientas/ofertas-del-mes.mjs`).

## Automático, sin mantenimiento
- **Ofertas del mes**: cada mes se eligen solos productos al azar con 10% (`CONFIG.ofertaMensual`).
- **Tasa BCV**: se actualiza sola.
- **Destacados**: los más vistos del mes (con el worker; si no, los productos con `destacado:true`).
- **Clientes**: lo que subas a `clientes/` aparece solo.

## Enlaces para medir de dónde llegan tus clientes
- Bio de Instagram: `https://gamexdrive.work/?utm_source=instagram`
- Estado / perfil de WhatsApp: `https://gamexdrive.work/?utm_source=whatsapp`
- El código QR ya incluye `?utm_source=qr`.
