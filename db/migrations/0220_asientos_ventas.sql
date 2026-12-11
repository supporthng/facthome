-- =====================================================================
-- 0220 · Contabilidad (4): asientos de ventas, cobros y cajas.
--   · empresas.contabilidad_desde: desde qué fecha se contabilizan solas las ventas, notas de crédito, movimientos de las
--     cuentas por cobrar (interés, mora, abonos, ajustes), gastos de caja y diferencias de cierre que llegan de las sucursales.
--     Sin fecha no se contabilizan (para no llenar el diario con años de historia sin que nadie lo pida).
--   · Índices para encontrar rápido lo que falta por contabilizar.
-- =====================================================================
ALTER TABLE empresas ADD COLUMN IF NOT EXISTS contabilidad_desde DATE;
CREATE INDEX IF NOT EXISTS ix_cont_asientos_origen_todos ON cont_asientos (origen_id) WHERE origen_id IS NOT NULL AND NOT anulado;
