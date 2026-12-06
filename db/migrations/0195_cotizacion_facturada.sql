-- 0195 · Cotización facturada: se factura una sola vez a su precio cotizado. Queda enlazada a la factura (o a la venta enviada a
-- caja) y en el historial del cliente; para venderle lo mismo otra vez se duplica como cotización nueva o como factura nueva.
ALTER TABLE cotizaciones ADD COLUMN IF NOT EXISTS venta_id      UUID REFERENCES ventas(id);
ALTER TABLE cotizaciones ADD COLUMN IF NOT EXISTS por_cobrar_id UUID REFERENCES ventas_por_cobrar(id);
ALTER TABLE cotizaciones ADD COLUMN IF NOT EXISTS facturada_en  TIMESTAMPTZ;
