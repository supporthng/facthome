-- 0211 · Evaluación crediticia: puntaje de la solicitud y «pedir revisión».
--   · REVISION: quien evalúa la devuelve al vendedor para completar datos (con su motivo); el vendedor envía una nueva.
--   · puntaje y evaluacion: lo que el sistema calculó al revisarla (criterios, límite e inicial sugeridos), para consultarlo después.
ALTER TABLE solicitudes_credito DROP CONSTRAINT IF EXISTS solicitudes_credito_estado_check;
ALTER TABLE solicitudes_credito ADD CONSTRAINT solicitudes_credito_estado_check CHECK (estado IN ('PENDIENTE','APROBADA','RECHAZADA','REVISION'));
ALTER TABLE solicitudes_credito ADD COLUMN IF NOT EXISTS puntaje SMALLINT CHECK (puntaje IS NULL OR puntaje BETWEEN 0 AND 100);
ALTER TABLE solicitudes_credito ADD COLUMN IF NOT EXISTS evaluacion JSONB;
