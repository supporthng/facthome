-- 0192 · Descuento general de la factura: un monto para toda la venta que se reparte entre las líneas en proporción a lo
-- que queda de cada una. Cada línea guarda su parte (también entra en venta_items.descuento, como los demás descuentos).
ALTER TABLE venta_items ADD COLUMN IF NOT EXISTS descuento_general NUMERIC(14,2) NOT NULL DEFAULT 0;
ALTER TABLE ventas_por_cobrar ADD COLUMN IF NOT EXISTS descuento_general NUMERIC(14,2) NOT NULL DEFAULT 0 CHECK (descuento_general >= 0);
