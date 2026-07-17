# bzCost

Webapp móvil para importar movimientos bancarios desde Excel/CSV, categorizar gastos y revisar un dashboard sencillo.

## Desarrollo local

```bash
npm install
npm run dev
```

La app se abre en `http://127.0.0.1:5173/`.

## Persistencia

Los datos se guardan en el navegador con `localStorage`, bajo la clave `bzcostes.state.v1`.

- Persisten al recargar la página.
- Persisten aunque borres movimientos desde el botón de reset, porque ese botón solo elimina `transactions`.
- Las categorías, colores y palabras clave se mantienen.
- Los datos no se sincronizan entre dispositivos o navegadores.
- Si cambias el dominio de producción, el navegador lo tratará como otra app y tendrá otro almacenamiento local.
- Si limpias datos del navegador o usas navegación privada, se perderán.

## Build

```bash
npm run build
```

El build genera `dist/`.

## Despliegue en Coolify

Este repo incluye un `Dockerfile` preparado para Coolify:

1. En Coolify, crea un nuevo recurso de tipo **Application**.
2. Conecta el repositorio `https://github.com/katobesto/bzCost.git`.
3. Selecciona despliegue por **Dockerfile**.
4. Usa la rama `main`.
5. No necesitas variables de entorno.
6. El contenedor expone el puerto `3000`.
7. Configura el dominio que quieras usar en Coolify.
8. Lanza **Deploy**.

Coolify construirá la app con Node y servirá el resultado con Nginx.

Si ves `no available server`, revisa en Coolify que el campo **Ports Exposes** o **Application Port** sea `3000`, que el contenedor esté en estado healthy y que el dominio esté configurado como `https://bzcost.javierbenzo.com`.

## Docker local

```bash
docker build -t bzcost .
docker run --rm -p 8080:3000 bzcost
```

Después abre `http://127.0.0.1:8080/`.

## Notas de seguridad

La app no envía los ficheros del banco a un servidor: la importación se procesa en el navegador. El contenedor solo sirve los archivos estáticos de la webapp.
