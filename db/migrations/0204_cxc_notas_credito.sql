-- 0204 · Facturas pendientes: lo que se revierte con una nota de crédito (devolución o anulación de una venta a crédito) se registra en la
-- nota (venta_id de la nota) y no se le restaba a la factura original, que seguía saliendo como pendiente completa aunque el cliente
-- ya no debiera eso. Ahora lo de la nota de crédito cuenta para su factura de origen.
CREATE OR REPLACE VIEW rpt_cxc_facturas AS
WITH cargos AS (
    SELECT m.id AS cargo_id, m.cliente_id, m.venta_id, m.sucursal_id, m.creado_en, m.monto AS cargo
      FROM cxc_movimientos m
     WHERE m.tipo = 'CARGO' AND m.monto > 0 AND m.venta_id IS NOT NULL
), aplicado AS (
    -- abonos y ajustes ligados a una factura (incluye lo revertido por sus notas de crédito)
    SELECT COALESCE(n.venta_origen_id, m.venta_id) AS venta_id, SUM(m.monto) AS neto
      FROM cxc_movimientos m
      LEFT JOIN ventas n ON n.id = m.venta_id AND n.tipo_documento IN ('E34','ANU') AND n.venta_origen_id IS NOT NULL
     WHERE m.venta_id IS NOT NULL AND m.tipo <> 'CARGO'
     GROUP BY COALESCE(n.venta_origen_id, m.venta_id)
), base AS (
    SELECT c.*, GREATEST(0, c.cargo + COALESCE(a.neto, 0)) AS pendiente_directo
      FROM cargos c LEFT JOIN aplicado a ON a.venta_id = c.venta_id
), libres AS (
    -- abonos «a la cuenta» (sin factura)
    SELECT cliente_id, -SUM(monto) AS total FROM cxc_movimientos WHERE venta_id IS NULL AND monto < 0 GROUP BY cliente_id
), acumulado AS (
    SELECT b.*, SUM(b.pendiente_directo) OVER (PARTITION BY b.cliente_id ORDER BY b.creado_en, b.cargo_id) AS acum
      FROM base b
)
SELECT a.cliente_id, a.venta_id, a.sucursal_id, a.creado_en, a.cargo,
       a.cargo - a.pendiente_directo AS aplicado_factura,
       GREATEST(0, LEAST(a.pendiente_directo, a.acum - COALESCE(l.total, 0))) AS pendiente
  FROM acumulado a LEFT JOIN libres l ON l.cliente_id = a.cliente_id;
