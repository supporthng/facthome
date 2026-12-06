# FactHome

Sistema para **vender, financiar y entregar muebles y electrodomésticos** en República Dominicana.

> Estado: **etapa 0**. Este repositorio arrancó como copia de FactPOS (sin historial ni datos de clientes) y se va
> transformando por etapas en un producto aparte. Mientras tanto, el código todavía lleva nombres de FactPOS.

## Qué es

- La **factura** es la venta. El **contrato** es la deuda: financiamiento con tasa plana por plazo y cuotas fijas.
- La **entrega** es un trámite aparte, con rutas, camiones y almacenes.
- Cobranza con cobradores en la calle, cobro en dólares a la tasa del día, garantía por número de serie y comisiones configurables.

## Documentos de referencia

- «FactHome · Diseño del sistema para mueblerías y electrodomésticos» (decisiones, etapas y reglas).
- «FactHome · Pantallas» (diseño visual de las pantallas) y «FactHome · Identidad» (marca).

## Base técnica heredada

La arquitectura (servidor por sucursal, nube central, sincronización, e-CF de la DGII) viene de FactPOS y está descrita en
[`docs/BASE-FACTPOS.md`](docs/BASE-FACTPOS.md). Los flujos de despliegue de FactPOS están en
`.github/workflows-desactivados/` y no corren hasta que FactHome tenga sus propios proyectos y secretos.

## Reglas del proyecto

Lea [`CLAUDE.md`](CLAUDE.md): datos de clientes, seguridad y decisiones de producto ya tomadas.
