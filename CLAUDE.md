# FactHome — reglas para Claude

FactHome es el sistema para tiendas de muebles y electrodomésticos, con ventas a crédito y
financiamiento. Nació como copia de FactPOS (RD), pero es un producto aparte: su modelo de datos
es distinto (contratos de financiamiento). No se comparte código, base ni claves con FactPOS.

## Reglas del dueño

- **Idioma:** responder siempre en español (mensajes, commits, PR y comentarios del código).
- **Fusionar:** un PR se fusiona **solo** cuando el dueño diga «actualiza», y siempre con *squash*.
  Mientras tanto, se abre el PR y se espera.
- **PR pequeños:** un tema por PR, siguiendo el plan de abajo.
- **Commits:** el mensaje termina con estas dos líneas (el modelo es el que hizo el cambio):

  ```
  Co-Authored-By: Claude <modelo> <noreply@anthropic.com>
  Claude-Session: <url de la sesión>
  ```

- **PR:** la descripción termina con `🤖 Generated with Claude Code`.
- **Claves:** nunca pedir, imprimir ni guardar en el repositorio claves, tokens o contraseñas.
- **Datos de clientes:** no leer ni copiar datos de clientes de ninguna base (tampoco de FactPOS).
  Solo datos de prueba inventados.
- **Esquema:** todo cambio de base de datos (migraciones en `db/migrations`) se prueba primero en
  una base local (`docker compose up -d` o PostgreSQL local + `npm run db:migrar`) antes del PR.

## Plan acordado

1. Renombrar FactPOS → FactHome (textos, instalador, empaquetado), este archivo, apagar los
   workflows que fallarían sin las claves de FactPOS.
2. Recortar lo que no aplica: mesas, farmacia, gomera, lavado, delivery, licorera.
3. Mueblería como base, con tipo de negocio fijo (sin selector): pantalla de productos
   (ProductosMueble, tabla `producto_mueble`) y de factura (NuevaFacturaMueble), que cobra en la
   misma computadora o envía a caja como «Por cobrar».
4. Después:
   - a) Contrato de financiamiento como entidad propia (la factura es la venta, el contrato es la
     deuda): inicial fija o %, tasas, cuotas semanales/quincenales/mensuales, tabla de
     amortización imprimible, abonos a capital, mora, refinanciamiento, cancelación anticipada,
     consolidación de facturas, financiar productos seleccionados, estado de cuenta, series y
     garantía dentro del contrato.
   - b) Vendedor por línea, descuento general y cargos (flete, armado), cotización y borrador.
   - c) Precio mínimo y descuento máximo con autorización de supervisor.
   - d) Pedidos desde la tableta del vendedor (se envían como «Por cobrar»).

## Pendiente de decidir

- **Portal de licencias y descargas:** dominio propio (p. ej. facthome.app) o sección del portal
  actual. El dueño verifica dominio y marca (ONAPI). Hasta entonces el código sigue apuntando a
  `factpos.app` (búsquese `factpos.app` para cambiarlo todo de una vez).
- Íconos y logos en PNG/ICO: aún muestran el dibujo de FactPOS (solo se cambió el nombre del archivo).

## Workflows desactivados

- `supabase.yml`, `padron-dgii.yml` y `vigilancia.yml` solo corren a mano hasta que FactHome tenga
  sus propios secretos. Para reactivarlos, devolver sus disparadores `push`/`schedule`.
- `paquete.yml` (instaladores) solo corre a mano hasta tener portal propio: sus instaladores
  apuntarían a `factpos.app`.
- Los de APK y apps de Windows (`*-android.yml`, `*-windows.yml`) ya no publican solos en cada push
  a `main`: en los PR solo compilan, y para publicar se corren a mano.
- `ci.yml` sigue activo (no necesita secretos).
