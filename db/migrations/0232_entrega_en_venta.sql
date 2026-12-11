-- =====================================================================
-- 0232 · Entrega a domicilio desde la venta
--   La venta enviada a caja guarda los datos de la entrega (fecha, franja, dirección, contacto e instrucciones).
--   Cuando la caja la cobra, la entrega queda programada en Entregas con todos los artículos de la factura.
-- =====================================================================
ALTER TABLE ventas_por_cobrar ADD COLUMN IF NOT EXISTS entrega JSONB;
