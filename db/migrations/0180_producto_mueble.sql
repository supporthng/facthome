-- =====================================================================
-- 0180 · Ficha de mueblería y electrodomésticos (tabla lateral, solo la usa la pantalla de productos de Mueblería)
--   · producto_mueble: modelo, color, material, medidas y peso, capacidad y voltaje, si se arma, si requiere transporte, bultos,
--     precio mínimo de venta y descuento máximo permitido. Todo es opcional; un producto sin fila funciona igual que siempre.
--   · No cambia la tabla productos ni ninguna otra: es aditiva. Las existencias, precios, series y garantías siguen donde estaban.
-- =====================================================================
CREATE TABLE IF NOT EXISTS producto_mueble (
    producto_id          UUID PRIMARY KEY REFERENCES productos(id) ON DELETE CASCADE,
    modelo               VARCHAR(60),
    color                VARCHAR(40),
    material             VARCHAR(60),
    ancho_cm             NUMERIC(7,1) CHECK (ancho_cm IS NULL OR ancho_cm > 0),
    alto_cm              NUMERIC(7,1) CHECK (alto_cm IS NULL OR alto_cm > 0),
    fondo_cm             NUMERIC(7,1) CHECK (fondo_cm IS NULL OR fondo_cm > 0),
    peso_kg              NUMERIC(8,2) CHECK (peso_kg IS NULL OR peso_kg > 0),
    capacidad            VARCHAR(40),
    voltaje              VARCHAR(20),
    se_arma              BOOLEAN NOT NULL DEFAULT false,
    requiere_transporte  BOOLEAN NOT NULL DEFAULT false,
    bultos               SMALLINT CHECK (bultos IS NULL OR bultos BETWEEN 1 AND 99),
    precio_minimo        NUMERIC(14,2) CHECK (precio_minimo IS NULL OR precio_minimo >= 0),
    descuento_max_pct    NUMERIC(5,2) CHECK (descuento_max_pct IS NULL OR descuento_max_pct BETWEEN 0 AND 100),
    actualizado_en       TIMESTAMPTZ NOT NULL DEFAULT now()
);
