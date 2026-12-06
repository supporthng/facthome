/**
 * Contenido de las PROPUESTAS comerciales del portal: una por tipo de sistema (la edición estándar y cada edición).
 * Lo que el proveedor envía a un posible cliente: para quién es, qué problemas resuelve y qué funciones trae.
 * Los textos salen de lo que el sistema hace hoy; si una función no existe todavía, no se promete aquí.
 */
export interface TarjetaProp { i: string; t: string; d: string; l?: string[] }
export interface AreaProp { nombre: string; titulo: string; intro: string; tarjetas: TarjetaProp[] }
export interface PropuestaTipo {
  /** id de la edición (EDICIONES) o «ESTANDAR» para FactHome a secas */
  id: string;
  slug: string;
  nombre: string;
  /** a quién va dirigida: «Para mueblerías y tiendas de electrodomésticos» */
  para: string;
  titulo: string;
  resumen: string;
  /** problemas del día a día que resuelve (lenguaje del dueño del negocio) */
  retos: { t: string; d: string }[];
  areas: AreaProp[];
  /** frase breve para el mensaje de WhatsApp: viñetas */
  viñetas: string[];
}

/** Lo que trae TODA edición de FactHome (se muestra al final de cada propuesta). */
export const BASE_COMUN: TarjetaProp[] = [
  { i: "🧾", t: "Facturación electrónica e-CF", d: "Comprobantes fiscales electrónicos de la DGII, con su código QR y envío por correo al cliente." },
  { i: "🏬", t: "Varias sucursales", d: "Todas sus tiendas conectadas, con inventario propio por sucursal y administración desde un solo lugar." },
  { i: "📶", t: "Sigue vendiendo sin internet", d: "La caja tiene el catálogo en memoria: si se cae el internet, factura y sincroniza al volver." },
  { i: "🔐", t: "Usuarios, permisos y PIN", d: "Cada empleado ve y hace solo lo que le toca; los descuentos, anulaciones y cambios de precio piden PIN de supervisor y quedan auditados." },
  { i: "📊", t: "Reportes y cierres de caja", d: "Ventas, ganancias, impuestos y cuadre de cada turno con conteo ciego, por sucursal o todas juntas." },
  { i: "🌐", t: "Acceso desde cualquier lugar", d: "Entre a su administración desde la computadora o el celular, con una dirección fija para su empresa." },
  { i: "⬆️", t: "Se actualiza solo", d: "Nuevas versiones sin perder lo que ya tiene cargado, con soporte cercano." },
];

export const PASOS: { t: string; d: string }[] = [
  { t: "Prueba gratis 15 días", d: "Descargue el instalador y úselo sin pagar y sin tarjeta." },
  { t: "Cargamos su inventario", d: "Traiga sus productos desde Excel o CSV: usted indica qué columna es cada dato y se revisa antes de cargar." },
  { t: "Capacitamos a su equipo", d: "Cajeros y administradores aprenden con manuales ilustrados y acompañamiento." },
  { t: "Activamos su licencia", d: "Cuando esté conforme, activamos su licencia y sigue con todo ya cargado." },
];

export const PROPUESTAS: PropuestaTipo[] = [
  // ------------------------------------------------------------------------------------------ FactHome estándar
  {
    id: "ESTANDAR", slug: "tienda", nombre: "FactHome Comercio",
    para: "Para minimarkets, colmados, licorerías, supermercados y tiendas en general",
    titulo: "Venda más rápido y tenga su inventario bajo control",
    resumen: "Punto de venta e inventario para comercios: caja ágil con lector de código de barras, precios por nivel, ofertas y facturación electrónica.",
    retos: [
      { t: "Cajas lentas y errores al cobrar", d: "Con el escaneo instantáneo y el cálculo automático de ITBIS, la fila se mueve y el cajero no se equivoca." },
      { t: "No saber cuánto tiene ni cuánto gana", d: "Existencias por sucursal, kardex y margen de ganancia a la vista antes de fijar un precio." },
      { t: "Promociones que se hacen a mano", d: "2x1, paga 5 lleva 6, precio especial o paquetes: se programan una vez y la caja las aplica sola." },
      { t: "Facturar a la DGII", d: "Comprobantes electrónicos desde la misma caja, con RNC verificado." },
    ],
    areas: [
      { nombre: "Caja", titulo: "La caja: rápida, clara y a prueba de errores", intro: "El cajero solo factura. El catálogo vive en la caja, así que escanear no espera al servidor.", tarjetas: [
        { i: "⚡", t: "Escaneo instantáneo", d: "Lector de código de barras, cantidades con 3*código, etiquetas de balanza y búsqueda por nombre." },
        { i: "💳", t: "Pago mixto", d: "Efectivo, tarjeta, transferencia y crédito en la misma factura, con cambio." },
        { i: "⏸️", t: "Ventas en pausa", d: "Pause una venta y retómela después; sobrevive aunque se reinicie la caja." },
        { i: "🖥️", t: "Pantalla del cliente", d: "Segunda pantalla con los productos, el total y las ofertas del negocio." },
        { i: "🛵", t: "Delivery", d: "Pedido, despacho, entrega y liquidación del repartidor, activable por sucursal." },
      ] },
      { nombre: "Precios y ofertas", titulo: "Precios al instante y promociones que se aplican solas", intro: "Un solo motor calcula precios, ofertas y cupones: la caja y el servidor dan exactamente el mismo resultado.", tarjetas: [
        { i: "💲", t: "Tres niveles de precio", d: "Detalle, mayor y especial; cada cliente trae su nivel y el cajero no tiene que elegirlo." },
        { i: "📈", t: "Ganancia y margen", d: "ITBIS desglosado, margen sobre la venta y alerta de precio bajo el costo." },
        { i: "🏷️", t: "Ofertas", d: "Porcentaje, precio especial, lleva y paga, por volumen y paquetes («3 por 2,500»), con fechas, horarios y tope de unidades." },
        { i: "🎟️", t: "Cupones", d: "Cupones con monto o porcentaje, límite de usos y vigencia." },
      ] },
      { nombre: "Inventario y compras", titulo: "Sepa cuánto tiene, dónde está y a cuánto le costó", intro: "Cada sucursal tiene su inventario y todo movimiento queda en el kardex.", tarjetas: [
        { i: "📚", t: "Productos y presentaciones", d: "Ficha completa con varias presentaciones y códigos de barra, marca, ITBIS y foto." },
        { i: "📊", t: "Existencias y kardex", d: "Mínimos y máximos, y el historial de cada entrada y salida con costo promedio." },
        { i: "🛬", t: "Compras a proveedores", d: "La factura entra al inventario y recalcula el costo promedio." },
        { i: "🔁", t: "Traspasos y conteos", d: "Mueva mercancía entre sucursales y haga conteos físicos a ciegas con ajuste automático." },
        { i: "📥", t: "Importar desde Excel", d: "Traiga su inventario de otro sistema sin digitarlo de nuevo." },
      ] },
      { nombre: "Clientes y cobros", titulo: "Venda a crédito sin perder el control", intro: "Los clientes con crédito, sus abonos y sus estados de cuenta, en un solo lugar.", tarjetas: [
        { i: "💰", t: "Cuentas por cobrar", d: "Clientes a crédito, abonos y estados de cuenta de todas las sucursales." },
        { i: "📝", t: "Cotizaciones y pedidos", d: "Prepare cotizaciones y envíelas por correo; los pedidos al por mayor se alistan y se facturan." },
        { i: "🧑‍💼", t: "FactHome Vendedor", d: "El vendedor arma la venta desde su PC o su teléfono y la envía a la caja, donde el cajero cobra." },
      ] },
    ],
    viñetas: ["Cobrar rápido: escáner, pago mixto y ventas en pausa", "Facturar con e-CF ante la DGII desde la misma caja", "Tener el inventario al día, con el costo y la ganancia de cada producto", "Aplicar ofertas, 2x1 y precios por cliente de forma automática", "Seguir vendiendo aunque se caiga el internet", "Controlar varias sucursales, cuadres de caja y permisos con PIN"],
  },
  // ------------------------------------------------------------------------------------------ Mueblería
  {
    id: "MUEBLERIA", slug: "muebleria", nombre: "FactHome Mueblería",
    para: "Para mueblerías y tiendas de electrodomésticos",
    titulo: "Venta a plazos, cobranza en ruta y entregas bajo control",
    resumen: "Todo lo del punto de venta, más planes de financiamiento, cuotas y mora, cobro en ruta, entregas con chofer y garantías por número de serie.",
    retos: [
      { t: "Cuotas y atrasos en cuadernos", d: "Cada venta a plazos genera su plan de cuotas; el sistema calcula la mora y le dice quién está atrasado." },
      { t: "Cobradores en la calle", d: "Recibos de ingreso y cobranza en ruta, con lo cobrado por cada cobrador al cierre." },
      { t: "Entregas que se pierden", d: "Cada entrega queda asignada a un chofer, con su estado hasta que el cliente recibe." },
      { t: "Garantías sin respaldo", d: "El número de serie de cada equipo queda ligado a la factura y a su garantía." },
    ],
    areas: [
      { nombre: "Venta a plazos", titulo: "Financie sus ventas sin llevar cuentas a mano", intro: "Defina sus planes y el sistema arma las cuotas, la inicial y el contrato.", tarjetas: [
        { i: "📅", t: "Planes de financiamiento", d: "Defina cuántas cuotas, la inicial y el interés de cada plan; el cajero solo elige el plan del cliente." },
        { i: "🧮", t: "Plan de cuotas", d: "Calendario de cuotas por cliente con lo pagado, lo pendiente y el próximo vencimiento." },
        { i: "⏰", t: "Mora y recuperación", d: "Cálculo de mora, clientes atrasados y seguimiento para recuperar lo vencido." },
        { i: "📄", t: "Documentos de la venta", d: "Pagaré y contrato impresos desde el sistema, con los datos del cliente y de la venta." },
      ] },
      { nombre: "Cobranza", titulo: "Cobre a tiempo, en la tienda o en la calle", intro: "Cada pago queda registrado con su recibo y se aplica a la cuota que corresponde.", tarjetas: [
        { i: "🧾", t: "Recibos de ingreso", d: "Abonos y pagos de cuotas con recibo impreso y aplicado al plan del cliente." },
        { i: "🛣️", t: "Cobranza en ruta", d: "Reparta los clientes por cobrador y registre lo cobrado en la calle." },
        { i: "💰", t: "Cuentas por cobrar", d: "Todo lo que le deben, por cliente y por sucursal, con estados de cuenta." },
      ] },
      { nombre: "Entregas y garantías", titulo: "Lo que vende llega a su destino y queda garantizado", intro: "Del almacén a la casa del cliente, con responsable en cada paso.", tarjetas: [
        { i: "🚚", t: "Entregas con chofer", d: "Programe la entrega, asigne el chofer y siga su estado hasta la recepción." },
        { i: "🏷️", t: "Series y garantías", d: "Registre el número de serie y la garantía de cada equipo vendido." },
        { i: "📝", t: "Cotizaciones", d: "Prepare cotizaciones con el plan de pago y envíelas por correo." },
      ] },
      { nombre: "Tienda", titulo: "Y todo el punto de venta", intro: "La mueblería también necesita una caja ágil y un inventario ordenado.", tarjetas: [
        { i: "⚡", t: "Caja rápida", d: "Escaneo, pago mixto, descuentos con PIN y ventas en pausa." },
        { i: "📚", t: "Inventario", d: "Existencias por sucursal, kardex, compras y traspasos entre tiendas y almacenes." },
        { i: "🏷️", t: "Ofertas y precios", d: "Niveles de precio, ofertas y control de ganancia." },
      ] },
    ],
    viñetas: ["Venta a plazos con planes de cuotas, inicial y mora", "Cobranza en ruta y recibos de ingreso", "Entregas con chofer y garantías por número de serie", "Facturación electrónica e inventario por sucursal"],
  },
  // ------------------------------------------------------------------------------------------ Boutique
  {
    id: "BOUTIQUE", slug: "boutique", nombre: "FactHome Boutique",
    para: "Para tiendas de ropa, zapatos, carteras y accesorios, con una o varias sucursales",
    titulo: "Cada modelo con sus tallas y colores, y todo cuadrado",
    resumen: "Todo lo del punto de venta, más modelos con tallas y colores, existencia de cada talla por sucursal, etiquetas con código de barras y el aviso de lo que no se vende.",
    retos: [
      { t: "«¿Tienes esta en mi talla?»", d: "Cada talla y color tiene su existencia; vea al instante cuántas hay en cada sucursal." },
      { t: "Cientos de artículos por modelo", d: "Cree el modelo una vez, marque las tallas y los colores, y salen todas las combinaciones con su código de barras." },
      { t: "Etiquetar la mercancía", d: "Etiquetas con modelo, talla, color, precio y código de barras, listas para imprimir al recibir." },
      { t: "Lo que se queda en el rack", d: "Los modelos que no se venden desde hace meses aparecen solos para liquidarlos." },
    ],
    areas: [
      { nombre: "Modelos", titulo: "Un modelo, todas sus tallas", intro: "Cree todo de una vez y cambie el precio de un modelo completo.", tarjetas: [
        { i: "👗", t: "Tallas y colores", d: "Juegos de tallas para ropa, calzado de dama, caballero y niño, o la talla única de las carteras." },
        { i: "🔲", t: "Matriz de existencias", d: "Una cuadrícula de colores y tallas con lo que hay de cada una; las agotadas en rojo." },
        { i: "🏷️", t: "Etiquetas de código de barras", d: "Una por unidad, con el tamaño que use su impresora." },
        { i: "💲", t: "Precio de todo el modelo", d: "Cambie el precio una vez y se aplica a todas las variantes, con su historial." },
      ] },
      { nombre: "Caja", titulo: "Venda escribiendo o escaneando", intro: "El modelo, el color y la talla están en el nombre.", tarjetas: [
        { i: "⚡", t: "Caja rápida", d: "Escriba «sandalia negro 38» o escanee la etiqueta; cobre con comprobante fiscal." },
        { i: "💳", t: "Pago mixto", d: "Efectivo, tarjeta y transferencia, con cuadre al cierre del turno." },
        { i: "💵", t: "Comisión por vendedor", d: "Lo que le corresponde a cada vendedor, calculado solo." },
      ] },
      { nombre: "Inventario", titulo: "Sepa dónde está cada pieza", intro: "Existencias por sucursal y traspasos entre tiendas.", tarjetas: [
        { i: "🏪", t: "Existencia por sucursal", d: "Cuántas de cada talla hay en cada tienda, sin llamar por teléfono." },
        { i: "🔁", t: "Traspasos", d: "Mueva mercancía entre sucursales con su control." },
        { i: "📉", t: "Sin movimiento", d: "Modelos con existencia que no se venden desde hace más de 90 días." },
      ] },
    ],
    viñetas: ["Modelos con tallas y colores", "Etiquetas con código de barras", "Existencia por talla y sucursal", "Aviso de lo que no se vende"],
  },
];

export const propuestaPorId = (id: string) => PROPUESTAS.find((p) => p.id === id);
export const propuestaPorSlug = (s: string) => PROPUESTAS.find((p) => p.slug === s);
