-- =====================================================================
-- 0173 · Colecciones de productos (mueblería): una línea o estilo («Pasión»), una temporada («Navidad 2026»), una liquidación…
--   · colecciones: las crea el negocio una vez; se desactivan, no se borran.
--   · producto_colecciones: un producto puede estar en varias colecciones a la vez (y una colección tiene muchos productos).
--   Es de la administración (no se sincroniza a las cajas). No toca productos, precios ni existencias.
-- =====================================================================
CREATE TABLE IF NOT EXISTS colecciones (
    id          UUID PRIMARY KEY,
    empresa_id  UUID NOT NULL REFERENCES empresas(id),
    nombre      VARCHAR(60) NOT NULL CHECK (length(btrim(nombre)) >= 2),
    activo      BOOLEAN NOT NULL DEFAULT TRUE,
    creado_en   TIMESTAMPTZ NOT NULL DEFAULT now()
);
-- Sin repetidas aunque cambie la mayúscula: «Pasión» y «PASIÓN» son la misma
CREATE UNIQUE INDEX IF NOT EXISTS ux_colecciones_nombre ON colecciones (empresa_id, lower(nombre));

CREATE TABLE IF NOT EXISTS producto_colecciones (
    coleccion_id UUID NOT NULL REFERENCES colecciones(id) ON DELETE CASCADE,
    producto_id  UUID NOT NULL REFERENCES productos(id) ON DELETE CASCADE,
    PRIMARY KEY (coleccion_id, producto_id)
);
CREATE INDEX IF NOT EXISTS ix_producto_colecciones_producto ON producto_colecciones (producto_id);
