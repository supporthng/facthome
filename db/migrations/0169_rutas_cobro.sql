-- =====================================================================
-- 0169 · Rutas de cobro (mueblería)
--   · cobranza_rutas: una ruta con nombre (zona o barrio) y su cobrador responsable.
--   · cobranza_asignaciones: cada cuenta (plan) puede pertenecer a una ruta y tener un orden de visita dentro de ella.
--     La asignación a un cobrador sigue funcionando como antes (sin ruta).
--   · cobranza_entregas: el dinero que el cobrador entrega en la tienda al cerrar el día (para saber cuánto falta).
--   Es operación de la sucursal (no se sincroniza).
-- =====================================================================
CREATE TABLE IF NOT EXISTS cobranza_rutas (
    id          UUID PRIMARY KEY,
    empresa_id  UUID NOT NULL REFERENCES empresas(id),
    nombre      VARCHAR(60) NOT NULL,
    zona        VARCHAR(120),
    cobrador_id UUID NOT NULL REFERENCES usuarios(id),
    activa      BOOLEAN NOT NULL DEFAULT TRUE,
    creada_en   TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS ux_cobranza_rutas_nombre ON cobranza_rutas (empresa_id, lower(nombre));

ALTER TABLE cobranza_asignaciones ADD COLUMN IF NOT EXISTS ruta_id UUID REFERENCES cobranza_rutas(id) ON DELETE SET NULL;
ALTER TABLE cobranza_asignaciones ADD COLUMN IF NOT EXISTS orden INTEGER;
CREATE INDEX IF NOT EXISTS ix_cobranza_asignaciones_ruta ON cobranza_asignaciones (ruta_id, orden);

CREATE TABLE IF NOT EXISTS cobranza_entregas (
    id           UUID PRIMARY KEY,
    empresa_id   UUID NOT NULL REFERENCES empresas(id),
    cobrador_id  UUID NOT NULL REFERENCES usuarios(id),
    fecha        DATE NOT NULL,
    monto        NUMERIC(14,2) NOT NULL CHECK (monto > 0),
    nota         VARCHAR(200),
    recibido_por UUID REFERENCES usuarios(id),
    creada_en    TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS ix_cobranza_entregas ON cobranza_entregas (empresa_id, fecha, cobrador_id);
