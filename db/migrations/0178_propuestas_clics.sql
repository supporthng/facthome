-- =====================================================================
-- 0178 · Propuestas: clics al video y a la presentación
--   El mensaje de WhatsApp lleva el video y la presentación pasando por el portal (/propuesta/ir),
--   que cuenta cada apertura y la marca como vista antes de llevar al archivo.
-- =====================================================================
ALTER TABLE portal_propuestas ADD COLUMN IF NOT EXISTS videos          INTEGER NOT NULL DEFAULT 0;
ALTER TABLE portal_propuestas ADD COLUMN IF NOT EXISTS presentaciones  INTEGER NOT NULL DEFAULT 0;
