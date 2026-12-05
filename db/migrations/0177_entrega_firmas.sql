-- =====================================================================
-- 0177 · Firma del cliente al recibir la entrega (mueblería): la firma capturada en pantalla (imagen PNG) queda con la entrega.
--   La constancia en papel sigue valiendo: la firma digital es opcional. Tabla nueva: no altera las existentes.
-- =====================================================================
CREATE TABLE IF NOT EXISTS entrega_firmas (
    entrega_id  UUID PRIMARY KEY REFERENCES entregas(id) ON DELETE CASCADE,
    firma       TEXT NOT NULL CHECK (firma LIKE 'data:image/png;base64,%' AND length(firma) <= 250000),
    creada_en   TIMESTAMPTZ NOT NULL DEFAULT now()
);
