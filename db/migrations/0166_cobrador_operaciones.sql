-- =====================================================================
-- 0166 · App del cobrador (mueblería): operaciones hechas en la calle
--   El celular guarda cada cobro o visita con un identificador propio y los envía cuando hay internet. Si el envío se repite
--   (se cayó la señal a medias), el servidor reconoce el identificador y devuelve el mismo resultado: el cobro no se duplica.
--   Es operación de la sucursal (no se sincroniza).
-- =====================================================================
CREATE TABLE IF NOT EXISTS cobrador_operaciones (
    id           UUID PRIMARY KEY,                       -- lo genera el celular
    empresa_id   UUID NOT NULL REFERENCES empresas(id),
    usuario_id   UUID NOT NULL REFERENCES usuarios(id),
    tipo         VARCHAR(10) NOT NULL CHECK (tipo IN ('COBRO','GESTION')),
    hecha_en     TIMESTAMPTZ NOT NULL,                   -- cuándo ocurrió en la calle (hora del celular)
    recibida_en  TIMESTAMPTZ NOT NULL DEFAULT now(),
    resultado    JSONB NOT NULL
);
CREATE INDEX IF NOT EXISTS ix_cobrador_operaciones_usuario ON cobrador_operaciones (usuario_id, recibida_en DESC);
