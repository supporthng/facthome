/**
 * Datos de demostración: una mueblería con dos sucursales y 2 cajas, muebles y electrodomésticos con sus medidas,
 * series y garantía, juegos, planes de financiamiento, precios y existencia inicial. Todo inventado.
 * Uso: npm run semilla -w @facthome/servidor
 */
import path from "node:path";
import { fileURLToPath } from "node:url";
import "./entorno.js";
import { uuidv7 } from "@facthome/compartido";
import type { PoolClient } from "pg";
import { enTransaccion, pool } from "./db.js";
import { migrar } from "./migrar.js";
import { hashPin } from "./autorizacion.js";
import { hashClave } from "./sesion.js";

export const DEMO = {
  empresa: "01900000-0000-7000-8000-000000000001",
  sucursal: "01900000-0000-7000-8000-000000000002",
  almacen: "01900000-0000-7000-8000-000000000003",
  caja1: "01900000-0000-7000-8000-000000000011",
  caja2: "01900000-0000-7000-8000-000000000012",
  rolAdmin: "01900000-0000-7000-8000-000000000021",
  rolCajero: "01900000-0000-7000-8000-000000000022",
  admin: "01900000-0000-7000-8000-000000000031",
  cajera: "01900000-0000-7000-8000-000000000032",
  supervisor: "01900000-0000-7000-8000-000000000033",
  rolSupervisor: "01900000-0000-7000-8000-000000000023",
  itbis18: "01900000-0000-7000-8000-000000000041",
  exento: "01900000-0000-7000-8000-000000000042",
  precio1: "01900000-0000-7000-8000-000000000051",
  precio2: "01900000-0000-7000-8000-000000000052",
  precio3: "01900000-0000-7000-8000-000000000053",
  clienteFiado: "01900000-0000-7000-8000-000000000061",
  clienteMayorista: "01900000-0000-7000-8000-000000000062",
  sucursal2: "01900000-0000-7000-8000-000000000072",
  almacen2: "01900000-0000-7000-8000-000000000073",
  repartidor: "01900000-0000-7000-8000-000000000081",
};

// Catálogo de una mueblería y tienda de electrodomésticos (datos inventados). Códigos propios de 4 dígitos.
// sku, nombre, categoría, impuesto, costo, existencia inicial, mínimo, código, Precio 1 (detalle), Precio 2 (mayorista), Precio 3 (distribuidor)
const productos = [
  ["SAL001", "Sofá 3 plazas Lisboa", "Sala", "itbis18", "18500.00", 6, 2, "1001", "32995.00", "30500.00", "28900.00"],
  ["SAL002", "Juego de sala seccional Oslo", "Sala", "itbis18", "34000.00", 3, 1, "1002", "58995.00", "55000.00", "52500.00"],
  ["SAL003", "Butaca reclinable Milán", "Sala", "itbis18", "9800.00", 8, 2, "1003", "17495.00", "16200.00", "15400.00"],
  ["SAL004", "Mesa de centro Nogal", "Sala", "itbis18", "3900.00", 10, 3, "1004", "6995.00", "6500.00", "6200.00"],
  ["COM001", "Mesa de comedor Roma 6 puestos", "Comedor", "itbis18", "14000.00", 4, 1, "2001", "24995.00", "23200.00", "22000.00"],
  ["COM002", "Silla de comedor Roma", "Comedor", "itbis18", "2100.00", 30, 12, "2002", "3995.00", "3700.00", "3500.00"],
  ["COM003", "Vitrina Roma", "Comedor", "itbis18", "11500.00", 2, 1, "2003", "19995.00", "18500.00", "17600.00"],
  ["HAB001", "Cama queen Milán", "Habitación", "itbis18", "16500.00", 5, 2, "3001", "28995.00", "26900.00", "25500.00"],
  ["HAB002", "Mesita de noche Milán", "Habitación", "itbis18", "2900.00", 12, 4, "3002", "5495.00", "5100.00", "4850.00"],
  ["HAB003", "Gavetero 6 gavetas Milán", "Habitación", "itbis18", "8200.00", 4, 2, "3003", "14995.00", "13900.00", "13200.00"],
  ["COL001", "Colchón ortopédico queen", "Colchones", "itbis18", "12500.00", 9, 3, "4001", "21995.00", "20400.00", "19400.00"],
  ["COL002", "Colchón semiortopédico full", "Colchones", "itbis18", "7400.00", 2, 3, "4002", "12995.00", "12000.00", "11500.00"],
  ["ELE001", "Nevera 18 pies no frost", "Línea blanca", "itbis18", "31000.00", 5, 2, "5001", "47995.00", "45500.00", "43900.00"],
  ["ELE002", "Estufa 4 hornillas 30 pulgadas", "Línea blanca", "itbis18", "14800.00", 4, 2, "5002", "23995.00", "22500.00", "21500.00"],
  ["ELE003", "Lavadora automática 17 kg", "Línea blanca", "itbis18", "21500.00", 3, 2, "5003", "34995.00", "32900.00", "31500.00"],
  ["ELE004", "Aire acondicionado inverter 12 000 BTU", "Línea blanca", "itbis18", "19800.00", 7, 2, "5004", "32995.00", "30900.00", "29500.00"],
  ["TEC001", "Televisor 55 pulgadas 4K", "Electrónica", "itbis18", "26500.00", 6, 2, "6001", "41995.00", "39500.00", "37900.00"],
  ["TEC002", "Barra de sonido 2.1", "Electrónica", "itbis18", "5600.00", 1, 2, "6002", "9495.00", "8800.00", "8400.00"],
] as const;

/** Más productos para los datos de prueba de una instalación nueva (la demostración usa solo los de arriba) */
export const productosPrueba = [
  ["SAL005", "Sofá cama Valencia", "Sala", "itbis18", "14500.00", 4, 1, "1005", "24935.00", "23195.00", "22035.00"],
  ["SAL006", "Juego de sala 3-2-1 Toscana", "Sala", "itbis18", "42000.00", 2, 1, "1006", "72235.00", "67195.00", "63835.00"],
  ["SAL007", "Mueble para TV Nórdico", "Sala", "itbis18", "6200.00", 7, 2, "1007", "10660.00", "9915.00", "9420.00"],
  ["SAL008", "Butaca giratoria Bali", "Sala", "itbis18", "7800.00", 5, 2, "1008", "13410.00", "12475.00", "11850.00"],
  ["COM004", "Mesa de comedor Cristal 4 puestos", "Comedor", "itbis18", "9500.00", 4, 1, "2004", "16335.00", "15195.00", "14435.00"],
  ["COM005", "Silla Cristal", "Comedor", "itbis18", "1650.00", 24, 8, "2005", "2835.00", "2635.00", "2505.00"],
  ["COM006", "Bar de cocina Moka", "Comedor", "itbis18", "8900.00", 3, 1, "2006", "15305.00", "14235.00", "13525.00"],
  ["COM007", "Taburete Moka", "Comedor", "itbis18", "1900.00", 12, 4, "2007", "3265.00", "3035.00", "2885.00"],
  ["HAB004", "Cama full Lucca", "Habitación", "itbis18", "11800.00", 4, 1, "3004", "20290.00", "18875.00", "17930.00"],
  ["HAB005", "Litera Aventura", "Habitación", "itbis18", "13900.00", 2, 1, "3005", "23905.00", "22235.00", "21125.00"],
  ["HAB006", "Armario 3 puertas Lucca", "Habitación", "itbis18", "15500.00", 3, 1, "3006", "26655.00", "24795.00", "23555.00"],
  ["HAB007", "Tocador con espejo Lucca", "Habitación", "itbis18", "7300.00", 3, 1, "3007", "12550.00", "11675.00", "11090.00"],
  ["COL003", "Colchón king pillow top", "Colchones", "itbis18", "19800.00", 3, 1, "4003", "34050.00", "31675.00", "30090.00"],
  ["COL004", "Colchón twin juvenil", "Colchones", "itbis18", "4900.00", 6, 2, "4004", "8425.00", "7835.00", "7445.00"],
  ["ELE005", "Microondas 1.1 pies", "Línea blanca", "itbis18", "4300.00", 8, 3, "5005", "7390.00", "6875.00", "6530.00"],
  ["ELE006", "Lavadora semiautomática 12 kg", "Línea blanca", "itbis18", "11200.00", 5, 2, "5006", "19260.00", "17915.00", "17020.00"],
  ["ELE007", "Nevera 10 pies", "Línea blanca", "itbis18", "19500.00", 4, 2, "5007", "33535.00", "31195.00", "29635.00"],
  ["ELE008", "Abanico de pedestal 18 pulgadas", "Línea blanca", "itbis18", "1700.00", 15, 5, "5008", "2920.00", "2715.00", "2580.00"],
  ["ELE009", "Freezer horizontal 7 pies", "Línea blanca", "itbis18", "17800.00", 2, 1, "5009", "30610.00", "28475.00", "27050.00"],
  ["TEC003", "Televisor 43 pulgadas smart", "Electrónica", "itbis18", "14200.00", 6, 2, "6003", "24420.00", "22715.00", "21580.00"],
  ["TEC004", "Televisor 65 pulgadas 4K", "Electrónica", "itbis18", "39500.00", 2, 1, "6004", "67935.00", "63195.00", "60035.00"],
  ["TEC005", "Equipo de música 600 W", "Electrónica", "itbis18", "8600.00", 4, 1, "6005", "14785.00", "13755.00", "13065.00"],
] as const;

/** Lo propio de muebles y electrodomésticos (tabla producto_mueble): modelo, color, material, medidas, capacidad, voltaje y entrega. */
const detalleMueble: Record<string, { modelo?: string; color?: string; material?: string; ancho?: number; alto?: number; fondo?: number; peso?: number;
  capacidad?: string; voltaje?: string; arma?: boolean; transporte?: boolean; bultos?: number; minimo?: number; descMax?: number }> = {
  SAL001: { modelo: "Lisboa", color: "Gris oxford", material: "Tela y madera", ancho: 210, alto: 88, fondo: 92, transporte: true, bultos: 1, minimo: 29500, descMax: 10 },
  SAL002: { modelo: "Oslo", color: "Beige", material: "Tela", ancho: 280, alto: 90, fondo: 170, transporte: true, bultos: 3, minimo: 52000, descMax: 10 },
  SAL003: { modelo: "Milán", color: "Marrón", material: "Piel sintética", ancho: 90, alto: 102, fondo: 95, transporte: true, bultos: 1, descMax: 10 },
  SAL004: { modelo: "Nogal", color: "Nogal", material: "Madera", ancho: 110, alto: 45, fondo: 60, arma: true, bultos: 1, descMax: 15 },
  COM001: { modelo: "Roma", color: "Caoba", material: "Caoba", ancho: 180, alto: 77, fondo: 95, arma: true, transporte: true, bultos: 2, minimo: 22000, descMax: 10 },
  COM002: { modelo: "Roma", color: "Caoba", material: "Caoba y tela", ancho: 46, alto: 98, fondo: 52, bultos: 1, descMax: 10 },
  COM003: { modelo: "Roma", color: "Caoba", material: "Caoba y cristal", ancho: 120, alto: 190, fondo: 45, transporte: true, bultos: 2, descMax: 10 },
  HAB001: { modelo: "Milán", color: "Blanco", material: "MDF", ancho: 165, alto: 120, fondo: 210, arma: true, transporte: true, bultos: 3, minimo: 25000, descMax: 10 },
  HAB002: { modelo: "Milán", color: "Blanco", material: "MDF", ancho: 50, alto: 55, fondo: 40, arma: true, bultos: 1, descMax: 15 },
  HAB003: { modelo: "Milán", color: "Blanco", material: "MDF", ancho: 100, alto: 110, fondo: 45, arma: true, transporte: true, bultos: 2, descMax: 10 },
  COL001: { color: "Blanco", material: "Resortes y espuma", ancho: 152, alto: 30, fondo: 203, transporte: true, bultos: 1, descMax: 10 },
  COL002: { color: "Blanco", material: "Espuma", ancho: 137, alto: 24, fondo: 190, transporte: true, bultos: 1, descMax: 10 },
  ELE001: { modelo: "NF-18", color: "Acero inoxidable", capacidad: "18 pies", voltaje: "110 V", peso: 78, transporte: true, bultos: 1, minimo: 44000, descMax: 8 },
  ELE002: { modelo: "E30-4", color: "Negra", capacidad: "4 hornillas", voltaje: "110 V", peso: 42, transporte: true, bultos: 1, descMax: 8 },
  ELE003: { modelo: "LA-17", color: "Blanca", capacidad: "17 kg", voltaje: "110 V", peso: 45, transporte: true, bultos: 1, descMax: 8 },
  ELE004: { modelo: "INV-12", color: "Blanco", capacidad: "12 000 BTU", voltaje: "220 V", transporte: true, bultos: 2, descMax: 8 },
  TEC001: { modelo: "UHD-55", color: "Negro", capacidad: "55 pulgadas", voltaje: "110 V", peso: 17, bultos: 1, minimo: 38500, descMax: 8 },
  TEC002: { modelo: "SB-21", color: "Negro", voltaje: "110 V", bultos: 1, descMax: 10 },
  SAL005: { modelo: "Valencia", color: "Azul marino", material: "Tela", ancho: 200, alto: 85, fondo: 95, transporte: true, bultos: 1, descMax: 10 },
  SAL006: { modelo: "Toscana", color: "Café", material: "Piel sintética", ancho: 220, alto: 95, fondo: 95, transporte: true, bultos: 3, descMax: 10 },
  SAL007: { modelo: "Nórdico", color: "Roble claro", material: "MDF", ancho: 160, alto: 50, fondo: 40, arma: true, bultos: 1, descMax: 15 },
  SAL008: { modelo: "Bali", color: "Mostaza", material: "Tela", ancho: 75, alto: 90, fondo: 78, bultos: 1, descMax: 10 },
  COM004: { modelo: "Cristal", color: "Negro", material: "Metal y cristal", ancho: 120, alto: 76, fondo: 80, arma: true, transporte: true, bultos: 2, descMax: 10 },
  COM005: { modelo: "Cristal", color: "Negro", material: "Metal y piel sintética", ancho: 44, alto: 92, fondo: 50, bultos: 1, descMax: 10 },
  COM006: { modelo: "Moka", color: "Wengué", material: "MDF", ancho: 120, alto: 105, fondo: 45, arma: true, bultos: 2, descMax: 10 },
  COM007: { modelo: "Moka", color: "Wengué", material: "Metal", ancho: 40, alto: 75, fondo: 40, bultos: 1, descMax: 10 },
  HAB004: { modelo: "Lucca", color: "Gris", material: "MDF", ancho: 145, alto: 110, fondo: 200, arma: true, transporte: true, bultos: 3, descMax: 10 },
  HAB005: { modelo: "Aventura", color: "Blanco y azul", material: "Pino", ancho: 100, alto: 160, fondo: 200, arma: true, transporte: true, bultos: 3, descMax: 10 },
  HAB006: { modelo: "Lucca", color: "Gris", material: "MDF", ancho: 135, alto: 190, fondo: 55, arma: true, transporte: true, bultos: 4, descMax: 10 },
  HAB007: { modelo: "Lucca", color: "Gris", material: "MDF y espejo", ancho: 110, alto: 160, fondo: 42, arma: true, bultos: 2, descMax: 10 },
  COL003: { color: "Blanco", material: "Resortes y espuma", ancho: 193, alto: 34, fondo: 203, transporte: true, bultos: 1, descMax: 10 },
  COL004: { color: "Blanco", material: "Espuma", ancho: 99, alto: 20, fondo: 190, bultos: 1, descMax: 10 },
  ELE005: { modelo: "MW-11", color: "Negro", capacidad: "1.1 pies", voltaje: "110 V", peso: 12, bultos: 1, descMax: 8 },
  ELE006: { modelo: "SA-12", color: "Blanca", capacidad: "12 kg", voltaje: "110 V", peso: 28, transporte: true, bultos: 1, descMax: 8 },
  ELE007: { modelo: "NF-10", color: "Gris", capacidad: "10 pies", voltaje: "110 V", peso: 52, transporte: true, bultos: 1, descMax: 8 },
  ELE008: { modelo: "AP-18", color: "Blanco", voltaje: "110 V", bultos: 1, descMax: 10 },
  ELE009: { modelo: "FH-7", color: "Blanco", capacidad: "7 pies", voltaje: "110 V", peso: 40, transporte: true, bultos: 1, descMax: 8 },
  TEC003: { modelo: "SM-43", color: "Negro", capacidad: "43 pulgadas", voltaje: "110 V", peso: 8, bultos: 1, descMax: 8 },
  TEC004: { modelo: "UHD-65", color: "Negro", capacidad: "65 pulgadas", voltaje: "110 V", peso: 24, bultos: 1, descMax: 8 },
  TEC005: { modelo: "MX-600", color: "Negro", voltaje: "110 V", peso: 11, bultos: 1, descMax: 10 },
};
/** Electrodomésticos y electrónica: número de serie por unidad y 12 meses de garantía (los colchones, 24 meses sin serie). */
const conSerie = new Set(["ELE001", "ELE002", "ELE003", "ELE004", "TEC001", "TEC002", "ELE005", "ELE006", "ELE007", "ELE009", "TEC003", "TEC004", "TEC005"]);
const garantia: Record<string, number> = { ELE001: 12, ELE002: 12, ELE003: 12, ELE004: 12, TEC001: 12, TEC002: 6, COL001: 24, COL002: 12,
  ELE005: 12, ELE006: 12, ELE007: 12, ELE008: 6, ELE009: 12, TEC003: 12, TEC004: 12, TEC005: 6, COL003: 24, COL004: 12 };

/** Ids de la empresa donde se carga el catálogo de mueblería (impuesto ITBIS 18 % y las tres listas de precio) */
export interface DestinoCatalogo { empresa: string; sucursal: string; almacen: string; admin: string; itbis18: string; precio1: string; precio2: string; precio3: string }

type FilaProducto = readonly [string, string, string, string, string, number, number, string, string, string, string];
/** Inserta productos de mueblería (con presentación, código, precios, detalle de mueble y existencia inicial). Devuelve sus ids por sku. */
export async function insertarProductos(q: (sql: string, p: unknown[]) => Promise<unknown>, e: DestinoCatalogo, cats: Record<string, string>, lista: readonly FilaProducto[]) {
  const ids: Record<string, string> = {};
  const listas = [e.precio1, e.precio2, e.precio3];
  for (const [sku, nombre, cat, imp, costo, stock, minimo, codigo, ...niveles] of lista) {
    const pid = uuidv7(), prid = uuidv7();
    await q(`INSERT INTO productos (id, empresa_id, sku, nombre, unidad_base, impuesto_id, costo_promedio, categoria_id, usa_series, garantia_meses)
             VALUES ($1,$2,$3,$4,'UND',$5,$6,$7,$8,$9)`,
      [pid, e.empresa, sku, nombre, e[imp as "itbis18"], costo, cats[cat], conSerie.has(sku), garantia[sku] ?? 0]);
    await q("INSERT INTO presentaciones (id, producto_id, nombre, factor, es_principal) VALUES ($1,$2,'Unidad',1,true)", [prid, pid]);
    await q("INSERT INTO codigos_barra (codigo, empresa_id, presentacion_id) VALUES ($1,$2,$3)", [codigo, e.empresa, prid]);
    for (const [n, precio] of niveles.entries()) {
      await q("INSERT INTO precios (id, lista_precio_id, presentacion_id, precio) VALUES ($1,$2,$3,$4)", [uuidv7(), listas[n], prid, precio]);
    }
    const d = detalleMueble[sku] ?? {};
    await q(`INSERT INTO producto_mueble (producto_id, modelo, color, material, ancho_cm, alto_cm, fondo_cm, peso_kg, capacidad, voltaje,
                                          se_arma, requiere_transporte, bultos, precio_minimo, descuento_max_pct)
             VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15)`,
      [pid, d.modelo ?? null, d.color ?? null, d.material ?? null, d.ancho ?? null, d.alto ?? null, d.fondo ?? null, d.peso ?? null,
       d.capacidad ?? null, d.voltaje ?? null, d.arma ?? false, d.transporte ?? false, d.bultos ?? null, d.minimo ?? null, d.descMax ?? null]);
    ids[sku] = pid;
    await q("INSERT INTO producto_sucursal (producto_id, sucursal_id, stock_minimo, stock_maximo) VALUES ($1,$2,$3,$4)", [pid, e.sucursal, minimo, minimo * 3]);
    await q(`INSERT INTO kardex_movimientos (id, sucursal_id, almacen_id, producto_id, tipo, cantidad, costo_unitario, documento_tipo, motivo, usuario_id)
             VALUES ($1,$2,$3,$4,'SALDO_INICIAL',$5,$6,'ajuste','Inventario inicial',$7)`,
      [uuidv7(), e.sucursal, e.almacen, pid, stock, costo, e.admin]);
  }
  return ids;
}

/**
 * Catálogo de una mueblería y tienda de electrodomésticos (inventado): categorías, productos con medidas, series y garantía,
 * colecciones, proveedores, juegos, cargos de flete y armado y el artículo de precio variable, con su existencia inicial.
 * Lo usan la demostración y los datos de prueba de una instalación nueva. Devuelve los ids de los productos por código (sku).
 */
export async function cargarCatalogoMuebleria(q: (sql: string, p: unknown[]) => Promise<unknown>, e: DestinoCatalogo, extra: readonly FilaProducto[] = []) {
  // Categorías del catálogo visual
  const cats: Record<string, string> = {};
  for (const [i, [nombre, color, icono]] of ([
    ["Sala", "#1559b5", "sofa"], ["Comedor", "#8a5a2b", "mesa"], ["Habitación", "#6d5d8a", "cama"], ["Colchones", "#4f7a8a", "cama"],
    ["Línea blanca", "#5b7f95", "nevera"], ["Electrónica", "#0f2744", "tv"], ["Juegos", "#e9a23b", "mesa"], ["Servicios", "#64748b", "servicio"],
  ] as const).entries()) {
    cats[nombre] = uuidv7();
    await q("INSERT INTO categorias (id, empresa_id, nombre, color, icono, orden) VALUES ($1,$2,$3,$4,$5,$6)", [cats[nombre], e.empresa, nombre, color, icono, i]);
  }
  const ids = await insertarProductos(q, e, cats, [...productos, ...extra]);
  // Los colchones se venden también por pedido (sin existencia): los trae la fábrica en la semana
  await q("UPDATE productos SET permite_sin_existencia = true WHERE empresa_id = $1 AND sku IN ('COL001','COL002')", [e.empresa]);
  await q("UPDATE productos SET permite_sin_existencia = false WHERE empresa_id = $1 AND sku NOT IN ('COL001','COL002')", [e.empresa]);
  await q(`UPDATE productos SET marca = v.marca
             FROM (VALUES ('ELE001','Frío Max'),('ELE002','Fogón'),('ELE003','Lava Pro'),('ELE004','Brisa'),('TEC001','Visión'),('TEC002','Visión'),('COL001','Descanso'),('COL002','Descanso')) v(sku, marca)
            WHERE productos.sku = v.sku AND productos.empresa_id = $1`, [e.empresa]);

  // Colecciones: piezas de una misma línea, para ofrecerlas juntas
  for (const [nombre, skus] of [["Roma", ["COM001", "COM002", "COM003"]], ["Milán", ["SAL003", "HAB001", "HAB002", "HAB003"]]] as const) {
    const col = uuidv7();
    await q("INSERT INTO colecciones (id, empresa_id, nombre) VALUES ($1,$2,$3)", [col, e.empresa, nombre]);
    for (const sku of skus) await q("INSERT INTO producto_colecciones (coleccion_id, producto_id) VALUES ($1,$2)", [col, ids[sku]]);
  }

  // Proveedores
  const prov1 = uuidv7(), prov2 = uuidv7();
  await q("INSERT INTO proveedores (id, empresa_id, rnc, nombre, telefono) VALUES ($1,$3,'101000011','Fábrica de Muebles del Cibao','809-555-1000'), ($2,$3,'101000022','Importadora de Electrodomésticos del Caribe','809-555-2000')",
    [prov1, prov2, e.empresa]);
  for (const [sku, prov, cod, costo] of [["SAL001", prov1, "LIS-3P", "18500.00"], ["COM001", prov1, "ROM-M6", "14000.00"], ["COM002", prov1, "ROM-S", "2100.00"], ["HAB001", prov1, "MIL-CQ", "16500.00"], ["ELE001", prov2, "NF18", "31000.00"], ["TEC001", prov2, "UHD55", "26500.00"]] as const) {
    await q("INSERT INTO producto_proveedores (producto_id, proveedor_id, codigo_proveedor, ultimo_costo, principal) VALUES ($1,$2,$3,$4,true)", [ids[sku], prov, cod, costo]);
  }

  // Juegos: varias piezas que se venden juntas; al venderlos se descuenta cada pieza del inventario
  for (const [sku, nombre, codigo, precio1, precio2, piezas] of [
    ["JUE001", "Juego de comedor Roma (mesa + 6 sillas)", "7001", "44995.00", "42000.00", [["COM001", 1], ["COM002", 6]]],
    ["JUE002", "Juego de habitación Milán (cama + 2 mesitas + gavetero)", "7002", "49995.00", "46900.00", [["HAB001", 1], ["HAB002", 2], ["HAB003", 1]]],
  ] as const) {
    const juego = uuidv7(), pres = uuidv7();
    await q(`INSERT INTO productos (id, empresa_id, sku, nombre, tipo, controla_stock, impuesto_id, categoria_id, permite_sin_existencia)
             VALUES ($1,$2,$3,$4,'COMBO',false,$5,$6,false)`, [juego, e.empresa, sku, nombre, e.itbis18, cats["Juegos"]]);
    await q("INSERT INTO presentaciones (id, producto_id, nombre, factor, es_principal) VALUES ($1,$2,'Juego',1,true)", [pres, juego]);
    await q("INSERT INTO codigos_barra (codigo, empresa_id, presentacion_id) VALUES ($1,$2,$3)", [codigo, e.empresa, pres]);
    await q("INSERT INTO precios (id, lista_precio_id, presentacion_id, precio) VALUES ($1,$2,$3,$4), ($5,$6,$3,$7)", [uuidv7(), e.precio1, pres, precio1, uuidv7(), e.precio2, precio2]);
    for (const [pieza, cantidad] of piezas) {
      await q("INSERT INTO producto_componentes (combo_id, componente_id, cantidad) VALUES ($1,$2,$3)", [juego, ids[pieza], cantidad]);
    }
    ids[sku] = juego;
  }

  // Cargos de la factura: flete y armado, de precio libre (el monto depende de la distancia y de lo que se arma)
  const cargo: Record<string, string> = {};
  for (const [sku, nombre, codigo, precio] of [["SER001", "Flete a domicilio", "9001", "1500.00"], ["SER002", "Armado e instalación", "9002", "800.00"]] as const) {
    const srv = uuidv7(), pres = uuidv7();
    cargo[sku] = srv;
    await q(`INSERT INTO productos (id, empresa_id, sku, nombre, tipo, controla_stock, impuesto_id, categoria_id, precio_variable, precio_variable_min, precio_variable_max)
             VALUES ($1,$2,$3,$4,'SERVICIO',false,$5,$6,true,100,25000)`, [srv, e.empresa, sku, nombre, e.itbis18, cats["Servicios"]]);
    await q("INSERT INTO presentaciones (id, producto_id, nombre, factor, es_principal) VALUES ($1,$2,'Servicio',1,true)", [pres, srv]);
    await q("INSERT INTO codigos_barra (codigo, empresa_id, presentacion_id) VALUES ($1,$2,$3)", [codigo, e.empresa, pres]);
    await q("INSERT INTO precios (id, lista_precio_id, presentacion_id, precio) VALUES ($1,$2,$3,$4)", [uuidv7(), e.precio1, pres, precio]);
  }

  await q("UPDATE empresas SET cargo_flete_id = $2, cargo_armado_id = $3 WHERE id = $1", [e.empresa, cargo["SER001"], cargo["SER002"]]);

  // Precio variable: artículos varios (la cajera escribe el precio dentro del rango)
  const varios = uuidv7(), variosPres = uuidv7();
  await q(`INSERT INTO productos (id, empresa_id, sku, nombre, tipo, controla_stock, impuesto_id, precio_variable, precio_variable_min, precio_variable_max)
           VALUES ($1,$2,'VAR001','Artículo varios','SERVICIO',false,$3,true,5,100000)`, [varios, e.empresa, e.itbis18]);
  await q("INSERT INTO presentaciones (id, producto_id, nombre, factor, es_principal) VALUES ($1,$2,'Unidad',1,true)", [variosPres, varios]);
  await q("INSERT INTO codigos_barra (codigo, empresa_id, presentacion_id) VALUES ('999',$1,$2)", [e.empresa, variosPres]);
  await q("INSERT INTO precios (id, lista_precio_id, presentacion_id, precio) VALUES ($1,$2,$3,100)", [uuidv7(), e.precio1, variosPres]);
  return ids;
}

export async function semilla() {
  await migrar(() => {});
  await enTransaccion(async (c) => {
    if (!(await cargarDemostracion(c))) return console.log("Los datos de demostración ya existen.");
    console.log("Datos de demostración creados.");
    console.log("  Administración: usuario admin, contraseña admin1234 (cámbiela)");
    console.log("  PIN de caja: María 1111 · Carlos (supervisor) 4321 · Administrador 1234");
    console.log("  Códigos: sofá 1001, mesa Roma 2001, nevera 5001, juego de comedor 7001, flete 9001");
    console.log(`  Sucursal principal: ${DEMO.sucursal}`);
    console.log(`  Caja 1: ${DEMO.caja1}`);
    console.log(`  Cajera: ${DEMO.cajera}`);
  });
}

/**
 * Crea la empresa de demostración «Mueblería Demo» dentro de la transacción dada (también desde la Administración,
 * como empresa de prueba aparte de la real). Devuelve false si ya existía.
 */
export async function cargarDemostracion(c: PoolClient) {
  {
    const ya = await c.query("SELECT 1 FROM empresas WHERE id = $1", [DEMO.empresa]);
    if (ya.rowCount) return false;

    const q = (sql: string, p: unknown[]) => c.query(sql, p);
    // Mueblería donde la misma persona factura, financia y cobra (se apaga en Datos de la empresa para enviar las facturas a caja)
    await q("INSERT INTO empresas (id, rnc, razon_social, nombre_comercial, tipo_negocio, una_sola_persona) VALUES ($1,'131000001','Mueblería Demo SRL','Mueblería Demo','MUEBLERIA',true)", [DEMO.empresa]);
    await q("INSERT INTO sucursales (id, empresa_id, codigo, nombre) VALUES ($1,$2,'S01','Sucursal Principal')", [DEMO.sucursal, DEMO.empresa]);
    await q("INSERT INTO almacenes (id, sucursal_id, nombre, es_principal) VALUES ($1,$2,'Salón de exhibición',true)", [DEMO.almacen, DEMO.sucursal]);
    await q("INSERT INTO sucursales (id, empresa_id, codigo, nombre) VALUES ($1,$2,'S02','Sucursal Norte')", [DEMO.sucursal2, DEMO.empresa]);
    await q("INSERT INTO almacenes (id, sucursal_id, nombre, es_principal) VALUES ($1,$2,'Salón de exhibición',true)", [DEMO.almacen2, DEMO.sucursal2]);
    await q("INSERT INTO cajas (id, sucursal_id, numero, nombre, almacen_id) VALUES ($1,$3,1,'Caja 1',$4), ($2,$3,2,'Caja 2',$4)", [DEMO.caja1, DEMO.caja2, DEMO.sucursal, DEMO.almacen]);
    await q(`INSERT INTO roles (id, empresa_id, nombre, permisos) VALUES
             ($1,$3,'Administrador','{*}'), ($2,$3,'Cajero','{venta.crear,turno.abrir,cxc.abono}')`, [DEMO.rolAdmin, DEMO.rolCajero, DEMO.empresa]);
    await q(`INSERT INTO usuarios (id, empresa_id, rol_id, nombre, usuario, clave_hash) VALUES
             ($1,$3,$4,'Administrador','admin','pendiente'), ($2,$3,$5,'María Cajera','maria','pendiente')`,
      [DEMO.admin, DEMO.cajera, DEMO.empresa, DEMO.rolAdmin, DEMO.rolCajero]);
    // Supervisor que aprueba descuentos y anulaciones con su PIN
    await q("INSERT INTO roles (id, empresa_id, nombre, permisos) VALUES ($1,$2,'Supervisor','{venta.crear,venta.descuento,venta.precio,venta.anular,venta.corregir,cliente.precio,caja.retiro,caja.gasto,cxc.abono}')",
      [DEMO.rolSupervisor, DEMO.empresa]);
    await q("INSERT INTO usuarios (id, empresa_id, rol_id, nombre, usuario, clave_hash, pin_hash) VALUES ($1,$2,$3,'Carlos Supervisor','carlos','pendiente',$4)",
      [DEMO.supervisor, DEMO.empresa, DEMO.rolSupervisor, hashPin(DEMO.empresa, "4321")]);
    await q("UPDATE usuarios SET pin_hash = $2 WHERE id = $1", [DEMO.admin, hashPin(DEMO.empresa, "1234")]);
    await q("UPDATE usuarios SET pin_hash = $2 WHERE id = $1", [DEMO.cajera, hashPin(DEMO.empresa, "1111")]);
    // Contraseña de demostración de la administración: admin / admin1234
    await q("UPDATE usuarios SET clave_hash = $2 WHERE id = $1", [DEMO.admin, await hashClave("admin1234")]);
    await q(`INSERT INTO impuestos (id, empresa_id, nombre, tipo, tasa) VALUES
             ($1,$3,'ITBIS 18%','ITBIS',0.18), ($2,$3,'Exento','ITBIS',0)`, [DEMO.itbis18, DEMO.exento, DEMO.empresa]);
    await q(`INSERT INTO listas_precio (id, empresa_id, nombre, nivel, es_predeterminada) VALUES
             ($1,$4,'Precio 1 · Detalle',1,true), ($2,$4,'Precio 2 · Mayorista',2,false), ($3,$4,'Precio 3 · Distribuidor',3,false)`,
      [DEMO.precio1, DEMO.precio2, DEMO.precio3, DEMO.empresa]);
    await q(`INSERT INTO clientes (id, empresa_id, tipo_documento, documento, nombre, telefono, direccion, limite_credito, lista_precio_id) VALUES
             ($1,$3,'CEDULA','00100000001','Juan Pérez','809-555-0101','C/ Primera 12, Los Mina, Santo Domingo Este',80000,NULL),
             ($2,$3,'RNC','130000002','Muebles y Hogar del Norte SRL','809-555-0202','Av. Estrella Sadhalá 45, Santiago',300000,$4)`,
      [DEMO.clienteFiado, DEMO.clienteMayorista, DEMO.empresa, DEMO.precio2]);
    await q(`INSERT INTO clientes (id, empresa_id, tipo_documento, documento, nombre, telefono, direccion, limite_credito) VALUES
             ($1,$2,'CEDULA','00100000002','Ana Rodríguez','829-555-0303','C/ Duarte 8, Villa Mella, Santo Domingo Norte',150000)`,
      [uuidv7(), DEMO.empresa]);

    // Financiamiento: mora del 5 % mensual sobre lo vencido con 5 días de gracia, y los planes que se ofrecen al facturar
    await q("INSERT INTO credito_config (empresa_id, mora_pct, dias_gracia) VALUES ($1, 5, 5)", [DEMO.empresa]);
    for (const [nombre, cuotas, frecuencia, interes, inicial, minimo] of [
      ["3 meses", 3, "MENSUAL", 5, 20, 0], ["6 meses", 6, "MENSUAL", 12, 20, 0], ["12 meses", 12, "MENSUAL", 24, 15, 15000],
      ["12 quincenas", 12, "QUINCENAL", 10, 20, 0], ["24 semanas", 24, "SEMANAL", 14, 25, 0],
    ] as const) {
      await q("INSERT INTO cxc_planes_catalogo (id, empresa_id, nombre, cuotas, frecuencia, interes_pct, inicial_min_pct, monto_minimo) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)",
        [uuidv7(), DEMO.empresa, nombre, cuotas, frecuencia, interes, inicial, minimo]);
    }

    await cargarCatalogoMuebleria(q, { empresa: DEMO.empresa, sucursal: DEMO.sucursal, almacen: DEMO.almacen, admin: DEMO.admin, itbis18: DEMO.itbis18,
      precio1: DEMO.precio1, precio2: DEMO.precio2, precio3: DEMO.precio3 });

    await q("INSERT INTO configuracion_sucursal (sucursal_id) VALUES ($1), ($2)", [DEMO.sucursal, DEMO.sucursal2]);
    // Chofer de las entregas
    await q("INSERT INTO repartidores (id, sucursal_id, nombre, telefono, vehiculo) VALUES ($1,$2,'Pedro Martínez','809-555-0303','Camión')",
      [DEMO.repartidor, DEMO.sucursal]);

    // Facturación electrónica (ambiente simulado) con rangos de prueba repartidos por sucursal
    await q(`INSERT INTO configuracion_fiscal (empresa_id, direccion_emisor, ambiente, transmisor)
             VALUES ($1, 'Av. Duarte 100, Santo Domingo', 'SIMULADO', 'SIMULADO')`, [DEMO.empresa]);
    for (const [tipo, hasta] of [["E31", 5000], ["E32", 100000], ["E34", 5000]] as const) {
      const aut = uuidv7();
      await q("INSERT INTO ecf_autorizaciones (id, empresa_id, tipo_ecf, desde, hasta, vence_en) VALUES ($1,$2,$3,1,$4,'2027-12-31')",
        [aut, DEMO.empresa, tipo, hasta]);
      const mitad = hasta / 2;
      await q(`INSERT INTO ecf_rangos (id, autorizacion_id, sucursal_id, tipo_ecf, desde, hasta, siguiente, vence_en) VALUES
               ($1,$3,$4,$5,1,$6,1,'2027-12-31'), ($2,$3,$7,$5,$8,$9,$8,'2027-12-31')`,
        [uuidv7(), uuidv7(), aut, DEMO.sucursal, tipo, mitad / 5, DEMO.sucursal2, mitad / 5 + 1, (mitad / 5) * 2]);
    }

    return true;
  }
}

// Se ejecuta solo con «npm run semilla» (las pruebas la importan y la llaman ellas mismas)
const esPrincipal = !!process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1]);
if (esPrincipal) {
  semilla()
    .then(() => pool.end())
    .catch((e) => {
      console.error(e);
      process.exit(1);
    });
}
