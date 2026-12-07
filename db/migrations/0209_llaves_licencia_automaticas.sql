-- 0209 · Llaves de licencias sin paso manual
--   · Portal: la primera vez que firma una licencia genera su par de llaves Ed25519. La privada se guarda CIFRADA
--     (AES-256-GCM con un secreto que solo está en las variables del servidor) y la pública se entrega a las instalaciones.
--     Si existe LICENCIAS_CLAVE_PRIVADA en las variables, manda esa (como antes).
--   · Instalaciones: guardan la llave pública del portal la primera vez que activan (queda fijada: una distinta se rechaza).
CREATE TABLE IF NOT EXISTS licencias_llave (
    id               SMALLINT PRIMARY KEY CHECK (id = 1),
    privada_cifrada  TEXT NOT NULL,        -- iv.tag.datos en base64url
    publica          TEXT NOT NULL,        -- SPKI DER en base64
    secreto_fuente   VARCHAR(40) NOT NULL, -- qué variable del servidor cifra la privada
    creada_en        TIMESTAMPTZ NOT NULL DEFAULT now()
);
ALTER TABLE licencia ADD COLUMN IF NOT EXISTS llave_publica TEXT;
