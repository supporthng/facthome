-- =====================================================================
-- 0221 · Formato 606: el RNC o la cédula de quien emitió el comprobante de un gasto de caja chica (sin él, el gasto no
--        puede ir en el 606). Vive en el servidor central.
-- =====================================================================
ALTER TABLE caja_chica_movimientos ADD COLUMN IF NOT EXISTS rnc_suplidor VARCHAR(11);
