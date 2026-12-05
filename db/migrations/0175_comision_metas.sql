-- =====================================================================
-- 0175 · Metas mensuales de cobro por vendedor (mueblería y cualquier negocio con comisiones)
--   La meta es lo que se espera que el vendedor logre cobrar en el mes (la misma base que la comisión: lo cobrado de sus facturas).
--   Solo sirve para ver el avance; no cambia el cálculo de la comisión ni lo ya generado. Tabla nueva: no altera las existentes.
-- =====================================================================
CREATE TABLE IF NOT EXISTS comision_metas (
    empresa_id    UUID NOT NULL REFERENCES empresas(id),
    usuario_id    UUID NOT NULL REFERENCES usuarios(id),
    meta_mensual  NUMERIC(14,2) NOT NULL CHECK (meta_mensual > 0),
    PRIMARY KEY (empresa_id, usuario_id)
);
