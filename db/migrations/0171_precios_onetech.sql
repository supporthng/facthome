-- =====================================================================
-- 0171 · Precios de Onetech (la matriz de planes y precios)
--   Onetech publica sus planes y precios (www.onetechrd.com/api/precios). El portal los baja y los guarda aquí como respaldo:
--   si Onetech no responde, la web y las licencias siguen usando la última copia buena.
-- =====================================================================
CREATE TABLE IF NOT EXISTS portal_precios_onetech (
    id             SMALLINT PRIMARY KEY DEFAULT 1 CHECK (id = 1),
    datos          JSONB NOT NULL,
    sincronizado_en TIMESTAMPTZ NOT NULL DEFAULT now(),
    ultimo_error   TEXT
);
