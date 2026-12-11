-- =====================================================================
-- 0222 · Recursos humanos (1): empleados y parámetros de nómina.
--   · empleados: ficha del trabajador (datos personales, puesto, sucursal, salario mensual, frecuencia y forma de pago,
--     AFP y ARS, cuenta para el pago). No se borran: se registra la salida (fecha y motivo).
--   · nomina_parametros: por empresa y año, el salario mínimo nacional de la TSS (base de los topes), los porcentajes del
--     trabajador y del empleador y la escala anual del ISR. Si un año no tiene fila, se usan los valores que trae el sistema.
--   Vive en el servidor central.
-- =====================================================================
CREATE TABLE IF NOT EXISTS empleados (
    id               UUID PRIMARY KEY,
    empresa_id       UUID NOT NULL REFERENCES empresas(id),
    numero           INTEGER NOT NULL,
    sucursal_id      UUID REFERENCES sucursales(id),
    nombres          VARCHAR(80) NOT NULL,
    apellidos        VARCHAR(80) NOT NULL,
    cedula           VARCHAR(11) NOT NULL,
    sexo             CHAR(1) CHECK (sexo IN ('M','F')),
    fecha_nacimiento DATE,
    telefono         VARCHAR(20),
    email            VARCHAR(120),
    direccion        VARCHAR(200),
    cargo            VARCHAR(80) NOT NULL,
    departamento     VARCHAR(60),
    fecha_ingreso    DATE NOT NULL,
    salario          NUMERIC(14,2) NOT NULL CHECK (salario >= 0),       -- mensual
    frecuencia_pago  VARCHAR(9) NOT NULL DEFAULT 'QUINCENAL' CHECK (frecuencia_pago IN ('QUINCENAL','MENSUAL')),
    forma_pago       VARCHAR(13) NOT NULL DEFAULT 'TRANSFERENCIA' CHECK (forma_pago IN ('TRANSFERENCIA','EFECTIVO','CHEQUE')),
    banco            VARCHAR(60),
    cuenta_banco     VARCHAR(30),
    afp              VARCHAR(60),
    ars              VARCHAR(60),
    exento_isr       BOOLEAN NOT NULL DEFAULT FALSE,
    usuario_id       UUID REFERENCES usuarios(id),
    fecha_salida     DATE,
    motivo_salida    VARCHAR(20) CHECK (motivo_salida IN ('RENUNCIA','DESAHUCIO','DESPIDO','DIMISION','MUTUO_ACUERDO','FIN_CONTRATO','OTRO')),
    nota_salida      VARCHAR(300),
    notas            VARCHAR(500),
    creado_en        TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS ux_empleados_numero ON empleados (empresa_id, numero);
CREATE UNIQUE INDEX IF NOT EXISTS ux_empleados_cedula ON empleados (empresa_id, cedula);

CREATE TABLE IF NOT EXISTS nomina_parametros (
    empresa_id       UUID NOT NULL REFERENCES empresas(id),
    anio             SMALLINT NOT NULL,
    salario_minimo   NUMERIC(14,2) NOT NULL,     -- salario mínimo nacional de la TSS para los topes
    sfs_empleado     NUMERIC(6,4) NOT NULL,
    afp_empleado     NUMERIC(6,4) NOT NULL,
    sfs_empleador    NUMERIC(6,4) NOT NULL,
    afp_empleador    NUMERIC(6,4) NOT NULL,
    srl_empleador    NUMERIC(6,4) NOT NULL,
    infotep          NUMERIC(6,4) NOT NULL,
    tope_sfs         SMALLINT NOT NULL,          -- en salarios mínimos
    tope_afp         SMALLINT NOT NULL,
    tope_srl         SMALLINT NOT NULL,
    escala_isr       JSONB NOT NULL,             -- [{desde, cuota, tasa}] anual
    actualizado_en   TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (empresa_id, anio)
);
