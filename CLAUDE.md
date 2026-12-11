# FactHome — reglas para Claude

FactHome es el sistema para tiendas de muebles y electrodomésticos, con ventas a crédito y
financiamiento. Nació como copia de FactPOS (RD), pero es un producto aparte: su modelo de datos
es distinto (contratos de financiamiento). No se comparte código, base ni claves con FactPOS.

## Dirección del producto

FactHome va hacia un **ERP comercial integral**: multiempresa, multisucursal y con funcionamiento en la nube y local
(servidor central en la nube, servidor local por sucursal que sincroniza, y caja que factura sin internet).
Ya están la venta, el crédito y la cobranza. Lo que falta, en este orden (cada parte se apoya en la anterior):
1. Cuentas por pagar (proveedores: compras a crédito, vencimientos y pagos).
2. Bancos y tesorería (cuentas, depósitos, transferencias, caja chica y conciliación).
3. Contabilidad (catálogo de cuentas, asientos automáticos, balance y estado de resultados) y reportes 606, 607 y 608.
4. Recursos humanos y nómina (TSS e ISR).
5. CRM (interesados, seguimiento y campañas).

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
2. Recortar lo que no aplica: mesas (corte completo), farmacia, gomera, lavado, licorera (medidas de trago),
   salón (peluquería y barbería), boutique (tallas y colores), delivery (pedidos y cobro contra entrega) y lo de
   supermercado (pesables, ofertas y cupones). Los combos van en un PR aparte (#17): en la mueblería podrían servir
   para los juegos (comedor, habitación). **Se quedan:** Entregas con sus choferes, pedidos de clientes, compras
   «en oferta del proveedor», los anuncios de la pantalla del cliente y el volumen y grado de alcohol del producto.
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

## Fase 2: edición Departamentos

FactHome pasará a ser también sistema de **tienda por departamentos** (electrodomésticos, hogar, supermercado,
ferretería) como una **edición del mismo proyecto**, no un proyecto aparte: una sola caja para todos los departamentos y
el financiamiento disponible donde aplique (reglas por departamento: p. ej. el supermercado no se financia).
Lo de supermercado que se recortó (ofertas, cupones, pesables) se hará de nuevo cuando llegue la fase 2, ya pensado
para departamentos. Lo general de tienda que queda no se borra: la edición Mueblería lo esconde y la edición
Departamentos lo enciende.

## Pendiente de decidir

- **Portal de licencias y descargas:** funciona en Vercel (proyecto `facthome`, equipo onetech) con las variables de
  Cloudflare puestas. Direcciones: el portal en `portal.facthome.app` (la raíz lleva a `/entrar`); cada cliente en
  `<empresa>.facthome.app` (túnel fijo de Cloudflare al activar la licencia); `facthome.app` y `www` llevan a la página
  de Onetech y siguen sirviendo a las instalaciones de antes. Falta: verificar la marca (ONAPI) y poner los precios
  de los planes.
- **Llaves de licencias:** automáticas. El portal genera su par Ed25519 la primera vez que firma, guarda la
  privada cifrada en su base (`licencias_llave`, con `SESION_SECRETO` o `CLAVE_ACCESO` de las variables del servidor)
  y entrega la pública con cada licencia; cada instalación la fija al activar. `LICENCIAS_CLAVE_PRIVADA` y
  `LLAVE_PUBLICA_PROVEEDOR` siguen sirviendo si se ponen, pero no hacen falta.
- **Onetech** (onetechrd.com) también vende FactHome: la integración del portal con sus precios y activaciones
  se queda (ediciones de FactHome: `base` y `muebleria`).
- Prefijos propios: clave de licencia `FHS-`, número de licencia `FHOM-`, código de conexión `FH-`,
  código de enlace `FHS1-`.

## Identidad

Símbolo «la F es la casa» (la F se dobla en techo; brazo del medio en miel). Colores: azul marino `#0F2744`,
azul `#1559B5` (acción, «Home»), fondo `#F3F6FA`, crema `#F7F0E6` (trazo del símbolo) y miel `#E9A23B` (acento).
Antes era tinta y terracota; el dueño eligió el azul (dic. 2026). Letra: Plus Jakarta Sans. Detalle en `marca/README.md`.
Las pantallas (caja y administración) usan la paleta y la letra Plus Jakarta Sans
(`@fontsource-variable/plus-jakarta-sans`, incluida en las apps: funciona sin internet).

## Workflows desactivados

- `supabase.yml` (migraciones a la base `facthome` de Supabase en cada cambio de `db/migrations` en `main`) y
  `padron-dgii.yml` (día 1 de cada mes) ya están activos con el secreto `SUPABASE_DB_URL`.
- `vigilancia.yml` solo corre a mano hasta tener `CENTRAL_URL` y `CRON_SECRET`.
- `paquete.yml` (instaladores) se corre a mano cuando el dueño decide publicar.
- Los de APK y apps de Windows (`*-android.yml`, `*-windows.yml`) ya no publican solos en cada push
  a `main`: en los PR solo compilan, y para publicar se corren a mano.
- `ci.yml` sigue activo (no necesita secretos).
