-- =====================================================================
-- 0179 · Garantía extendida: ligar cada extensión a la factura con que se cobró (opcional)
--   Solo agrega una columna opcional a la tabla nueva garantia_extensiones (0176). No toca ventas ni ninguna tabla del camino de ventas.
-- =====================================================================
ALTER TABLE garantia_extensiones ADD COLUMN IF NOT EXISTS venta_id UUID REFERENCES ventas(id);
