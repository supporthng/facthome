-- 0198 · Refinanciar y consolidar contratos (punto 4a)
--   · Un contrato puede cubrir varias facturas (consolidación): cxc_plan_facturas. Lo pagado del contrato es lo que entra a esas facturas.
--     cxc_planes.venta_id queda como la factura principal (a ella se cargan el interés y la mora del contrato).
--   · Refinanciar: lo que se debe de una o varias facturas pasa a un contrato nuevo; los contratos anteriores quedan REFINANCIADO.
CREATE TABLE IF NOT EXISTS cxc_plan_facturas (
    plan_id  UUID NOT NULL REFERENCES cxc_planes(id) ON DELETE CASCADE,
    venta_id UUID NOT NULL REFERENCES ventas(id),
    PRIMARY KEY (plan_id, venta_id)
);
CREATE INDEX IF NOT EXISTS ix_cxc_plan_facturas_venta ON cxc_plan_facturas (venta_id);
INSERT INTO cxc_plan_facturas (plan_id, venta_id)
SELECT p.id, p.venta_id FROM cxc_planes p JOIN ventas v ON v.id = p.venta_id ON CONFLICT DO NOTHING;

ALTER TABLE cxc_planes DROP CONSTRAINT IF EXISTS cxc_planes_estado_check;
ALTER TABLE cxc_planes ADD CONSTRAINT cxc_planes_estado_check CHECK (estado IN ('ACTIVO','PAGADO','CANCELADO','REFINANCIADO'));
ALTER TABLE cxc_planes ADD COLUMN IF NOT EXISTS refinanciado_por UUID REFERENCES cxc_planes(id);
