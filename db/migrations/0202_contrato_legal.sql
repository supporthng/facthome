-- 0202 · Textos del contrato de venta condicional y del pagaré, escritos por la empresa (con sus variables {{…}}).
--   NULL = se usa el modelo que trae el sistema.
ALTER TABLE credito_config ADD COLUMN IF NOT EXISTS contrato_texto TEXT;
ALTER TABLE credito_config ADD COLUMN IF NOT EXISTS pagare_texto TEXT;
