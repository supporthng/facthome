-- =====================================================================
-- 0165 · Módulo BOUTIQUE (ropa, zapatos, carteras y accesorios por modelo, talla y color)
--   · modelos_prenda: el modelo («Sandalia Mía»), con su temporada.
--   · producto_variante: cada talla/color es un PRODUCTO normal (existencia, código de barras y precio propios, sincronizado a las
--     sucursales como cualquier producto); esta tabla lo agrupa bajo su modelo. La agrupación vive en la central.
-- =====================================================================
CREATE TABLE IF NOT EXISTS modelos_prenda (
    id            UUID PRIMARY KEY,
    empresa_id    UUID NOT NULL REFERENCES empresas(id),
    nombre        VARCHAR(100) NOT NULL,
    prefijo       VARCHAR(10) NOT NULL,
    marca         VARCHAR(60),
    temporada     VARCHAR(30),
    activo        BOOLEAN NOT NULL DEFAULT TRUE,
    creado_en     TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS ux_modelos_prenda_nombre ON modelos_prenda (empresa_id, lower(nombre));

CREATE TABLE IF NOT EXISTS producto_variante (
    producto_id   UUID PRIMARY KEY REFERENCES productos(id) ON DELETE CASCADE,
    modelo_id     UUID NOT NULL REFERENCES modelos_prenda(id) ON DELETE CASCADE,
    talla         VARCHAR(20) NOT NULL DEFAULT '',
    color         VARCHAR(30) NOT NULL DEFAULT '',
    UNIQUE (modelo_id, talla, color)
);
CREATE INDEX IF NOT EXISTS ix_producto_variante_modelo ON producto_variante (modelo_id);
