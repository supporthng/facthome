-- =====================================================================
-- 0172 · Inversión en las propuestas
--   La propuesta puede llevar su desglose de precios (cada línea con su porqué), calculado por Onetech al crearla y guardado tal cual:
--   así el cliente ve siempre lo que se le cotizó, aunque luego cambien los precios.
-- =====================================================================
ALTER TABLE portal_propuestas ADD COLUMN IF NOT EXISTS inversion JSONB;
