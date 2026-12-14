-- =====================================================================
-- 0233 · Borrar la empresa de prueba
--   Las tablas de documentos (ventas, pagos, kardex, cuentas por cobrar, compras…) son inmutables. La única excepción
--   es borrar la empresa de prueba completa: el servidor lo hace en una sola transacción con
--   SET LOCAL facthome.borrando_empresa_prueba = 'si', y solo con las filas de esa empresa.
--   Los cambios (UPDATE) siguen prohibidos siempre.
-- =====================================================================
CREATE OR REPLACE FUNCTION fn_inmutable() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF TG_OP = 'DELETE' AND current_setting('facthome.borrando_empresa_prueba', true) = 'si' THEN
        RETURN OLD;
    END IF;
    RAISE EXCEPTION 'La tabla % es inmutable: registre un movimiento inverso', TG_TABLE_NAME;
END $$;
