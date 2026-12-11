-- =====================================================================
-- 0216 · Conciliación bancaria: cuadrar cada cuenta con el estado del banco.
--   · bancos_conciliaciones: una por corte (la fecha y el saldo final que trae el estado del banco). Mientras está ABIERTA se
--     marcan los movimientos que aparecen en el estado; se cierra solo cuando la diferencia es cero y entonces esos
--     movimientos quedan «conciliados» (ya no se anulan). Hay a lo sumo una abierta por cuenta, y cada corte va después del anterior.
--   · bancos_movimientos.conciliacion_id: la conciliación donde se marcó el movimiento.
--   Vive en el servidor central; no baja a las sucursales.
-- =====================================================================
CREATE TABLE IF NOT EXISTS bancos_conciliaciones (
    id            UUID PRIMARY KEY,
    empresa_id    UUID NOT NULL REFERENCES empresas(id),
    cuenta_id     UUID NOT NULL REFERENCES bancos_cuentas(id),
    fecha_corte   DATE NOT NULL,
    saldo_banco   NUMERIC(14,2) NOT NULL,                 -- saldo final según el estado del banco
    estado        VARCHAR(8) NOT NULL DEFAULT 'ABIERTA' CHECK (estado IN ('ABIERTA','CERRADA')),
    notas         VARCHAR(300),
    creada_por    UUID REFERENCES usuarios(id),
    creada_en     TIMESTAMPTZ NOT NULL DEFAULT now(),
    cerrada_por   UUID REFERENCES usuarios(id),
    cerrada_en    TIMESTAMPTZ
);
CREATE UNIQUE INDEX IF NOT EXISTS ux_bancos_conc_abierta ON bancos_conciliaciones (cuenta_id) WHERE estado = 'ABIERTA';
CREATE INDEX IF NOT EXISTS ix_bancos_conc_cuenta ON bancos_conciliaciones (cuenta_id, fecha_corte);

ALTER TABLE bancos_movimientos ADD COLUMN IF NOT EXISTS conciliacion_id UUID REFERENCES bancos_conciliaciones(id);
CREATE INDEX IF NOT EXISTS ix_bancos_mov_conc ON bancos_movimientos (conciliacion_id) WHERE conciliacion_id IS NOT NULL;
