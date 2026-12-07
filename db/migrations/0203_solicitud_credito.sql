-- 0203 · Solicitud y aprobación de crédito: antes de financiar, la ficha de evaluación del cliente (trabajo, ingresos, referencias…)
-- que el gerente aprueba con un límite. La empresa decide si se exige para vender a plazos (credito_config.exigir_solicitud).
CREATE TABLE IF NOT EXISTS solicitudes_credito (
    id                 UUID PRIMARY KEY,
    empresa_id         UUID NOT NULL REFERENCES empresas(id),
    cliente_id         UUID NOT NULL REFERENCES clientes(id),
    estado             VARCHAR(10) NOT NULL DEFAULT 'PENDIENTE' CHECK (estado IN ('PENDIENTE','APROBADA','RECHAZADA')),
    datos              JSONB NOT NULL,
    limite_solicitado  NUMERIC(14,2),
    limite_aprobado    NUMERIC(14,2),
    motivo             VARCHAR(300),
    vence              DATE,
    creado_por         UUID REFERENCES usuarios(id),
    creado_en          TIMESTAMPTZ NOT NULL DEFAULT now(),
    revisado_por       UUID REFERENCES usuarios(id),
    revisado_en        TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS ix_solicitudes_credito_cliente ON solicitudes_credito (cliente_id, creado_en DESC);
CREATE INDEX IF NOT EXISTS ix_solicitudes_credito_pendientes ON solicitudes_credito (empresa_id) WHERE estado = 'PENDIENTE';

ALTER TABLE credito_config ADD COLUMN IF NOT EXISTS exigir_solicitud BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE credito_config ADD COLUMN IF NOT EXISTS solicitud_meses SMALLINT NOT NULL DEFAULT 12 CHECK (solicitud_meses BETWEEN 1 AND 60);
