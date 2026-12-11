-- =====================================================================
-- 0225 · Recursos humanos (4): liquidación de prestaciones al terminar el contrato.
--   · nominas.tipo LIQUIDACION: una nómina de un solo empleado con lo que le corresponde según el motivo de la salida
--     (salario pendiente, preaviso, cesantía, vacaciones y regalía proporcional); se aprueba, se paga y hace su asiento.
--   · nomina_lineas.detalle: el desglose (días y montos de cada concepto).
-- =====================================================================
ALTER TABLE nominas DROP CONSTRAINT IF EXISTS nominas_tipo_check;
ALTER TABLE nominas ALTER COLUMN tipo TYPE VARCHAR(11);
ALTER TABLE nominas ADD CONSTRAINT nominas_tipo_check CHECK (tipo IN ('ORDINARIA','REGALIA','LIQUIDACION'));
ALTER TABLE nomina_lineas ADD COLUMN IF NOT EXISTS detalle JSONB;
