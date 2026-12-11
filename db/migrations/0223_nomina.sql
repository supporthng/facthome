-- =====================================================================
-- 0223 · Recursos humanos (2): nómina.
--   · nominas: número consecutivo, quincena o mes (desde, hasta, fecha de pago), de toda la empresa o de una sucursal.
--     BORRADOR (se ajusta cada empleado) → APROBADA → PAGADA (con la cuenta del banco, o en efectivo) → o ANULADA.
--   · nomina_lineas: un empleado: días, salario del período, horas extra, comisiones, bonos, otros ingresos; SFS, AFP e ISR
--     del trabajador; préstamos y otros descuentos; neto; y los aportes de la empresa (SFS, AFP, riesgos laborales, INFOTEP).
--   · bancos_movimientos: tipo NOMINA y nomina_id (el pago de la nómina sale de la cuenta del banco).
--   Vive en el servidor central.
-- =====================================================================
CREATE TABLE IF NOT EXISTS nominas (
    id             UUID PRIMARY KEY,
    empresa_id     UUID NOT NULL REFERENCES empresas(id),
    numero         INTEGER NOT NULL,
    frecuencia     VARCHAR(9) NOT NULL CHECK (frecuencia IN ('QUINCENAL','MENSUAL')),
    desde          DATE NOT NULL,
    hasta          DATE NOT NULL CHECK (hasta >= desde),
    fecha_pago     DATE NOT NULL,
    sucursal_id    UUID REFERENCES sucursales(id),
    estado         VARCHAR(9) NOT NULL DEFAULT 'BORRADOR' CHECK (estado IN ('BORRADOR','APROBADA','PAGADA','ANULADA')),
    cuenta_id      UUID REFERENCES bancos_cuentas(id),       -- de dónde salió el pago (null: efectivo)
    notas          VARCHAR(300),
    creada_por     UUID REFERENCES usuarios(id),
    creada_en      TIMESTAMPTZ NOT NULL DEFAULT now(),
    aprobada_por   UUID REFERENCES usuarios(id),
    aprobada_en    TIMESTAMPTZ,
    pagada_por     UUID REFERENCES usuarios(id),
    pagada_en      TIMESTAMPTZ,
    anulada_por    UUID REFERENCES usuarios(id),
    anulada_en     TIMESTAMPTZ,
    motivo_anulacion VARCHAR(300)
);
CREATE UNIQUE INDEX IF NOT EXISTS ux_nominas_numero ON nominas (empresa_id, numero);

CREATE TABLE IF NOT EXISTS nomina_lineas (
    id                UUID PRIMARY KEY,
    nomina_id         UUID NOT NULL REFERENCES nominas(id) ON DELETE CASCADE,
    empleado_id       UUID NOT NULL REFERENCES empleados(id),
    salario_mensual   NUMERIC(14,2) NOT NULL,
    dias              NUMERIC(5,2) NOT NULL,
    dias_periodo      NUMERIC(5,2) NOT NULL,
    salario           NUMERIC(14,2) NOT NULL,     -- del período, según los días
    horas_extra       NUMERIC(14,2) NOT NULL DEFAULT 0,
    comisiones        NUMERIC(14,2) NOT NULL DEFAULT 0,
    bonos             NUMERIC(14,2) NOT NULL DEFAULT 0,
    otros_ingresos    NUMERIC(14,2) NOT NULL DEFAULT 0,
    prestamos         NUMERIC(14,2) NOT NULL DEFAULT 0,  -- descuento de préstamos y avances al empleado
    otros_descuentos  NUMERIC(14,2) NOT NULL DEFAULT 0,
    bruto             NUMERIC(14,2) NOT NULL,
    sfs               NUMERIC(14,2) NOT NULL,
    afp               NUMERIC(14,2) NOT NULL,
    isr               NUMERIC(14,2) NOT NULL,
    neto              NUMERIC(14,2) NOT NULL,
    sfs_empleador     NUMERIC(14,2) NOT NULL,
    afp_empleador     NUMERIC(14,2) NOT NULL,
    srl               NUMERIC(14,2) NOT NULL,
    infotep           NUMERIC(14,2) NOT NULL,
    notas             VARCHAR(300),
    UNIQUE (nomina_id, empleado_id)
);

ALTER TABLE bancos_movimientos DROP CONSTRAINT IF EXISTS bancos_movimientos_tipo_check;
ALTER TABLE bancos_movimientos ADD CONSTRAINT bancos_movimientos_tipo_check
    CHECK (tipo IN ('DEPOSITO','RETIRO','TRANSFERENCIA','PAGO_PROVEEDOR','CARGO','INTERES','AJUSTE','CAJA_CHICA','NOMINA'));
ALTER TABLE bancos_movimientos ADD COLUMN IF NOT EXISTS nomina_id UUID REFERENCES nominas(id);
