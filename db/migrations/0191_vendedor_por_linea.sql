-- 0191 · Vendedor por línea: cada línea de la factura puede llevar su propio vendedor (una venta la cierran
-- dos vendedores: uno vendió la sala y otro la nevera). La comisión se reparte según lo que vendió cada uno.
-- Sin vendedor en la línea, cuenta quien armó la factura (como antes).
ALTER TABLE venta_items ADD COLUMN IF NOT EXISTS vendedor_id UUID REFERENCES usuarios(id);
CREATE INDEX IF NOT EXISTS ix_venta_items_vendedor ON venta_items (vendedor_id) WHERE vendedor_id IS NOT NULL;
