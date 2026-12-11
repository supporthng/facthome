-- 0229 · Vacaciones de los empleados (Código de Trabajo, art. 177): 14 días laborables por año de servicio, 18 desde el quinto año.
--   Cada registro es un período de vacaciones (desde, hasta y los días laborables que descuenta). Se anula (no se borra).
--   Lo ganado se calcula por los aniversarios desde la fecha de ingreso; el saldo es lo ganado menos lo vigente.
CREATE TABLE IF NOT EXISTS empleados_vacaciones (
    id               UUID PRIMARY KEY,
    empresa_id       UUID NOT NULL REFERENCES empresas(id),
    empleado_id      UUID NOT NULL REFERENCES empleados(id),
    desde            DATE NOT NULL,
    hasta            DATE NOT NULL CHECK (hasta >= desde),
    dias             SMALLINT NOT NULL CHECK (dias BETWEEN 1 AND 60),
    nota             VARCHAR(200),
    estado           VARCHAR(8) NOT NULL DEFAULT 'VIGENTE' CHECK (estado IN ('VIGENTE','ANULADA')),
    creado_por       UUID REFERENCES usuarios(id),
    creado_en        TIMESTAMPTZ NOT NULL DEFAULT now(),
    anulada_por      UUID REFERENCES usuarios(id),
    anulada_en       TIMESTAMPTZ,
    motivo_anulacion VARCHAR(200)
);
CREATE INDEX IF NOT EXISTS ix_empleados_vacaciones ON empleados_vacaciones (empleado_id, desde);
