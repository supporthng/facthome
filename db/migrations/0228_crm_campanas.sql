-- 0228 · CRM, segunda parte: campañas
--   · crm_campanas: a quién va (un grupo de clientes o de interesados), el mensaje y por dónde (WhatsApp o correo).
--   · crm_campana_destinos: la lista que se sacó al crearla (queda fija), si se le envió, qué respondió y su nota.
--     La conversión (compró después) se calcula con las ventas; no se guarda.
CREATE TABLE IF NOT EXISTS crm_campanas (
    id          UUID PRIMARY KEY,
    empresa_id  UUID NOT NULL REFERENCES empresas(id),
    numero      INTEGER NOT NULL,
    nombre      VARCHAR(100) NOT NULL,
    segmento    VARCHAR(15) NOT NULL CHECK (segmento IN ('TODOS','AL_DIA','ATRASADOS','POR_TERMINAR','SIN_COMPRAR','INTERESADOS')),
    parametro   INTEGER,
    mensaje     VARCHAR(700) NOT NULL,
    canal       VARCHAR(10) NOT NULL DEFAULT 'WHATSAPP' CHECK (canal IN ('WHATSAPP','CORREO')),
    estado      VARCHAR(10) NOT NULL DEFAULT 'ABIERTA' CHECK (estado IN ('ABIERTA','CERRADA')),
    creado_por  UUID REFERENCES usuarios(id),
    creado_en   TIMESTAMPTZ NOT NULL DEFAULT now(),
    cerrada_en  TIMESTAMPTZ
);
CREATE UNIQUE INDEX IF NOT EXISTS ux_crm_campanas_numero ON crm_campanas (empresa_id, numero);

CREATE TABLE IF NOT EXISTS crm_campana_destinos (
    id             UUID PRIMARY KEY,
    campana_id     UUID NOT NULL REFERENCES crm_campanas(id) ON DELETE CASCADE,
    cliente_id     UUID REFERENCES clientes(id),
    interesado_id  UUID REFERENCES crm_interesados(id),
    nombre         VARCHAR(150) NOT NULL,
    telefono       VARCHAR(20),
    correo         VARCHAR(150),
    enviado_en     TIMESTAMPTZ,
    enviado_por    UUID REFERENCES usuarios(id),
    respuesta      VARCHAR(13) CHECK (respuesta IN ('INTERESADO','NO_INTERESA','SIN_RESPUESTA')),
    nota           VARCHAR(200)
);
CREATE INDEX IF NOT EXISTS ix_crm_campana_destinos ON crm_campana_destinos (campana_id);
