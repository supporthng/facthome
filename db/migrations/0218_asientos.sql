-- =====================================================================
-- 0218 · Contabilidad (2): asientos y sus líneas (libro diario).
--   · cont_asientos: número consecutivo por empresa, fecha, concepto y de dónde salió (MANUAL por ahora; después VENTA, COBRO,
--     COMPRA, PAGO, BANCO… con origen_id). No se borran: se anulan con su motivo y dejan de contar.
--   · cont_lineas: cada línea va al debe o al haber (solo uno de los dos) de una cuenta de detalle. La suma del debe es igual
--     a la del haber en todo asiento (lo valida el servidor).
--   Vive en el servidor central; no baja a las sucursales.
-- =====================================================================
CREATE TABLE IF NOT EXISTS cont_asientos (
    id                UUID PRIMARY KEY,
    empresa_id        UUID NOT NULL REFERENCES empresas(id),
    numero            INTEGER NOT NULL,
    fecha             DATE NOT NULL,
    concepto          VARCHAR(300) NOT NULL,
    origen            VARCHAR(20) NOT NULL DEFAULT 'MANUAL',
    origen_id         UUID,
    sucursal_id       UUID REFERENCES sucursales(id),
    total             NUMERIC(16,2) NOT NULL CHECK (total > 0),
    anulado           BOOLEAN NOT NULL DEFAULT FALSE,
    anulado_por       UUID REFERENCES usuarios(id),
    anulado_en        TIMESTAMPTZ,
    motivo_anulacion  VARCHAR(300),
    usuario_id        UUID REFERENCES usuarios(id),
    creado_en         TIMESTAMPTZ NOT NULL DEFAULT now(),
    editado_en        TIMESTAMPTZ
);
CREATE UNIQUE INDEX IF NOT EXISTS ux_cont_asientos_numero ON cont_asientos (empresa_id, numero);
CREATE INDEX IF NOT EXISTS ix_cont_asientos_fecha ON cont_asientos (empresa_id, fecha);
CREATE INDEX IF NOT EXISTS ix_cont_asientos_origen ON cont_asientos (origen, origen_id) WHERE origen_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS cont_lineas (
    id           UUID PRIMARY KEY,
    asiento_id   UUID NOT NULL REFERENCES cont_asientos(id) ON DELETE CASCADE,
    cuenta_id    UUID NOT NULL REFERENCES cont_cuentas(id),
    orden        SMALLINT NOT NULL,
    debe         NUMERIC(16,2) NOT NULL DEFAULT 0 CHECK (debe >= 0),
    haber        NUMERIC(16,2) NOT NULL DEFAULT 0 CHECK (haber >= 0),
    descripcion  VARCHAR(200),
    CHECK ((debe > 0) <> (haber > 0))
);
CREATE INDEX IF NOT EXISTS ix_cont_lineas_asiento ON cont_lineas (asiento_id, orden);
CREATE INDEX IF NOT EXISTS ix_cont_lineas_cuenta ON cont_lineas (cuenta_id);
