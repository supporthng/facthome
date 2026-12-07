-- 0205 · Fotos de la cédula (frente y dorso) en la solicitud de crédito. Se guardan reducidas (JPEG, ~250 KB) y solo las ve quien revisa
-- solicitudes: no se mandan en las listas ni salen del servidor de la empresa.
ALTER TABLE solicitudes_credito ADD COLUMN IF NOT EXISTS cedula_frente TEXT;
ALTER TABLE solicitudes_credito ADD COLUMN IF NOT EXISTS cedula_dorso TEXT;
