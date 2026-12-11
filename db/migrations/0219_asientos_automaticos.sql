-- =====================================================================
-- 0219 · Contabilidad (3): asientos automáticos de compras, pagos a proveedores, bancos y caja chica.
--   · Cada operación tiene a lo sumo un asiento vivo (origen + origen_id); al anularse la operación, su asiento se anula.
--   · bancos_cuentas.cont_cuenta_id: la cuenta contable de cada cuenta bancaria (si no tiene, va a la del uso BANCOS).
--   · bancos_movimientos.contrapartida_id: en un depósito, retiro o ajuste anotado a mano, la otra cuenta del asiento
--     (sin ella el movimiento no se contabiliza solo).
--   Vive en el servidor central; no baja a las sucursales.
-- =====================================================================
CREATE UNIQUE INDEX IF NOT EXISTS ux_cont_asientos_origen_vivo ON cont_asientos (origen, origen_id) WHERE NOT anulado AND origen_id IS NOT NULL;
ALTER TABLE bancos_cuentas ADD COLUMN IF NOT EXISTS cont_cuenta_id UUID REFERENCES cont_cuentas(id);
ALTER TABLE bancos_movimientos ADD COLUMN IF NOT EXISTS contrapartida_id UUID REFERENCES cont_cuentas(id);
