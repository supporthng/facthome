-- =====================================================================
-- 0176 · Garantía extendida (mueblería): ampliar la garantía de una pieza ya vendida (por serie)
--   Cada extensión queda registrada (cuántos meses, desde cuándo hasta cuándo, quién y una nota con la factura o recibo con que se cobró)
--   y la garantía de la serie (series_producto.garantia_hasta) pasa a la nueva fecha: Servicio técnico ya la lee de ahí.
--   Tabla nueva: no altera las existentes.
-- =====================================================================
CREATE TABLE IF NOT EXISTS garantia_extensiones (
    id          UUID PRIMARY KEY,
    serie_id    UUID NOT NULL REFERENCES series_producto(id),
    meses       SMALLINT NOT NULL CHECK (meses BETWEEN 1 AND 60),
    desde       DATE NOT NULL,          -- la garantía anterior (o hoy, si ya había vencido o no tenía)
    hasta       DATE NOT NULL,          -- la nueva fecha
    nota        VARCHAR(200),
    usuario_id  UUID REFERENCES usuarios(id),
    creada_en   TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS ix_garantia_extensiones_serie ON garantia_extensiones (serie_id, creada_en);
