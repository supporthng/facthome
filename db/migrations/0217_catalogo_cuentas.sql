-- =====================================================================
-- 0217 · Contabilidad (1): catálogo de cuentas de cada empresa.
--   · cont_cuentas: árbol de cuentas con código jerárquico (1, 1.1, 1.1.01…). Las de grupo suman a sus hijas; solo las de
--     detalle reciben asientos. Tipo (activo, pasivo, capital, ingreso, costo, gasto) y naturaleza (deudora o acreedora).
--   · uso: la clave con que los asientos automáticos encuentran la cuenta (CAJA, BANCOS, CXC, VENTAS, ITBIS_POR_PAGAR…),
--     una cuenta por clave en cada empresa.
--   · El catálogo de fábrica se carga desde Contabilidad › Catálogo de cuentas (o se arma a mano).
--   Vive en el servidor central; no baja a las sucursales.
-- =====================================================================
CREATE TABLE IF NOT EXISTS cont_cuentas (
    id           UUID PRIMARY KEY,
    empresa_id   UUID NOT NULL REFERENCES empresas(id),
    codigo       VARCHAR(20) NOT NULL CHECK (codigo ~ '^[0-9]+(\.[0-9]+)*$'),
    nombre       VARCHAR(100) NOT NULL,
    tipo         VARCHAR(8) NOT NULL CHECK (tipo IN ('ACTIVO','PASIVO','CAPITAL','INGRESO','COSTO','GASTO')),
    naturaleza   VARCHAR(9) NOT NULL CHECK (naturaleza IN ('DEUDORA','ACREEDORA')),
    padre_id     UUID REFERENCES cont_cuentas(id),
    detalle      BOOLEAN NOT NULL DEFAULT TRUE,       -- recibe asientos (las de grupo solo suman)
    uso          VARCHAR(30),
    activa       BOOLEAN NOT NULL DEFAULT TRUE,
    creada_en    TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS ux_cont_cuentas_codigo ON cont_cuentas (empresa_id, codigo);
CREATE UNIQUE INDEX IF NOT EXISTS ux_cont_cuentas_uso ON cont_cuentas (empresa_id, uso) WHERE uso IS NOT NULL;
CREATE INDEX IF NOT EXISTS ix_cont_cuentas_padre ON cont_cuentas (padre_id);
