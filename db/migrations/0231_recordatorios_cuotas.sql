-- 0231 · Recordatorios de cuotas: antes de vencer y cuando se atrasa
--   · credito_config: si están activos, cuántos días antes y cuántos días después del vencimiento, los mensajes y si el correo sale solo.
--   · cxc_recordatorios: lo que ya se le recordó a cada cuota (una vez por tipo), para no repetir.
ALTER TABLE credito_config ADD COLUMN IF NOT EXISTS recordatorios_activos BOOLEAN NOT NULL DEFAULT TRUE;
ALTER TABLE credito_config ADD COLUMN IF NOT EXISTS recordatorio_dias_antes SMALLINT NOT NULL DEFAULT 2 CHECK (recordatorio_dias_antes BETWEEN 0 AND 15);
ALTER TABLE credito_config ADD COLUMN IF NOT EXISTS recordatorio_dias_despues SMALLINT NOT NULL DEFAULT 3 CHECK (recordatorio_dias_despues BETWEEN 1 AND 60);
ALTER TABLE credito_config ADD COLUMN IF NOT EXISTS recordatorio_mensaje_antes VARCHAR(500);
ALTER TABLE credito_config ADD COLUMN IF NOT EXISTS recordatorio_mensaje_atraso VARCHAR(500);
ALTER TABLE credito_config ADD COLUMN IF NOT EXISTS recordatorio_correo_automatico BOOLEAN NOT NULL DEFAULT FALSE;

CREATE TABLE IF NOT EXISTS cxc_recordatorios (
    id           UUID PRIMARY KEY,
    empresa_id   UUID NOT NULL REFERENCES empresas(id),
    plan_id      UUID NOT NULL REFERENCES cxc_planes(id),
    cuota        SMALLINT NOT NULL,
    tipo         VARCHAR(6) NOT NULL CHECK (tipo IN ('ANTES','ATRASO')),
    canal        VARCHAR(8) NOT NULL CHECK (canal IN ('WHATSAPP','CORREO','OMITIDO')),
    usuario_id   UUID REFERENCES usuarios(id),
    enviado_en   TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS ux_cxc_recordatorios ON cxc_recordatorios (plan_id, cuota, tipo);
