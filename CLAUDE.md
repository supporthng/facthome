# FactHome · reglas para asistentes y personal técnico

FactHome es el sistema para vender, financiar y entregar muebles y electrodomésticos (República Dominicana).
Nació de una copia de FactPOS, pero es un producto aparte. El diseño de referencia está en el documento
«FactHome · Diseño del sistema» y las pantallas en «FactHome · Pantallas». Responder siempre en español.

## Datos de los clientes (obligatorio)
- Los datos de cada negocio (precios, productos, inventarios, contratos, cuotas, clientes, cobros, reportes) son del negocio.
- **No leer, copiar, exportar ni mover datos de un negocio cliente** desde la base (SQL, panel, scripts), ni de FactPOS ni de FactHome,
  salvo autorización escrita del propio negocio y del dueño de FactHome en la conversación, indicando qué y para qué.
- Nunca traer datos de FactPOS a FactHome. Para revisar la base, consultar solo el esquema, conteos agregados o datos de prueba locales.
- Si una petición choca con esta regla, detenerse, explicarlo y pedir confirmación antes de hacer nada.
- Las demos y pruebas usan solo datos inventados.

## Seguridad
- Nunca pedir ni imprimir claves o tokens; los secretos del servidor van solo en la plataforma de despliegue, nunca `NEXT_PUBLIC_`.
- Cambios de esquema: probar primero en una base local limpia y luego aplicar la migración con cuidado.
- Los flujos de `.github/workflows-desactivados/` no corren; se reactivan de uno en uno con proyectos y secretos propios de FactHome.

## Decisiones del producto ya tomadas
- La factura es la venta; el contrato es la deuda; la entrega es un trámite aparte.
- Financiamiento con **tasa plana definida por plazo** (porcentaje por número de meses) y **cuotas fijas**. Un solo precio por producto: el crédito no lleva otro precio.
- Pagaré en papel. Consulta a buró: solo se anota el resultado. Cobradores en la calle: sí. Varias sucursales y varios almacenes: sí.
- Dólares: un interruptor de «cobro en dólares»; factura, contrato y cuotas siguen en pesos y el pago en dólares se convierte a la tasa del día (una sola para todas las sucursales, la fija la administración).
- Comisiones configurables. Equipo principal: escritorio y tableta.
- Mora, cancelación anticipada y tratamiento fiscal de intereses: **por definir con el contador**; no inventar reglas, dejar configurable.

## Forma de trabajo
- Cambios en PR pequeños. No fusionar sin que el dueño lo autorice.
