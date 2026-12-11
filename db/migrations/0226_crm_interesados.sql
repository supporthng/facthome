-- =====================================================================
-- 0226 · CRM (1): interesados y su seguimiento.
--   · crm_interesados: quien pregunta en la tienda, por WhatsApp, por teléfono o por la página, con lo que busca, cómo
--     piensa pagar, de dónde llegó, quién lo atiende, en qué etapa va (nuevo → contactado → cotizado → solicitud de crédito
--     → ganado o perdido) y cuándo toca volver a contactarlo. Al comprar se enlaza con su cliente.
--   · crm_actividades: lo que se hizo con cada interesado (llamada, WhatsApp, visita, nota, cotización y cambios de etapa).
--   Vive en el servidor central.
-- =====================================================================
CREATE TABLE IF NOT EXISTS crm_interesados (
    id               UUID PRIMARY KEY,
    empresa_id       UUID NOT NULL REFERENCES empresas(id),
    numero           INTEGER NOT NULL,
    sucursal_id      UUID REFERENCES sucursales(id),
    nombre           VARCHAR(120) NOT NULL,
    telefono         VARCHAR(20),
    email            VARCHAR(120),
    documento        VARCHAR(20),
    interes          VARCHAR(300) NOT NULL,          -- lo que busca: «juego de comedor de 6 sillas»
    monto_estimado   NUMERIC(14,2),
    forma_pago       VARCHAR(8) NOT NULL DEFAULT 'NO_SABE' CHECK (forma_pago IN ('CONTADO','CREDITO','NO_SABE')),
    origen           VARCHAR(9) NOT NULL DEFAULT 'TIENDA' CHECK (origen IN ('TIENDA','WHATSAPP','LLAMADA','PAGINA','REDES','REFERIDO','OTRO')),
    vendedor_id      UUID REFERENCES usuarios(id),
    etapa            VARCHAR(10) NOT NULL DEFAULT 'NUEVO' CHECK (etapa IN ('NUEVO','CONTACTADO','COTIZADO','SOLICITUD','GANADO','PERDIDO')),
    motivo_perdida   VARCHAR(200),
    cliente_id       UUID REFERENCES clientes(id),
    proximo_contacto TIMESTAMPTZ,
    notas            VARCHAR(500),
    creado_por       UUID REFERENCES usuarios(id),
    creado_en        TIMESTAMPTZ NOT NULL DEFAULT now(),
    actualizado_en   TIMESTAMPTZ NOT NULL DEFAULT now(),
    cerrado_en       TIMESTAMPTZ
);
CREATE UNIQUE INDEX IF NOT EXISTS ux_crm_interesados_numero ON crm_interesados (empresa_id, numero);
CREATE INDEX IF NOT EXISTS ix_crm_interesados_etapa ON crm_interesados (empresa_id, etapa, proximo_contacto);

CREATE TABLE IF NOT EXISTS crm_actividades (
    id             UUID PRIMARY KEY,
    interesado_id  UUID NOT NULL REFERENCES crm_interesados(id) ON DELETE CASCADE,
    tipo           VARCHAR(10) NOT NULL CHECK (tipo IN ('NOTA','LLAMADA','WHATSAPP','VISITA','COTIZACION','ETAPA')),
    texto          VARCHAR(500) NOT NULL,
    usuario_id     UUID REFERENCES usuarios(id),
    creado_en      TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS ix_crm_actividades ON crm_actividades (interesado_id, creado_en);
