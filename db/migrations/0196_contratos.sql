-- 0196 · Contrato de financiamiento como entidad (punto 4a, primera parte)
--   · Cada compra financiada es su propio contrato (cxc_planes): un cliente puede tener varios abiertos a la vez.
--   · Número de contrato por empresa (CON-0001).
--   · El interés y la mora del contrato se cargan a la factura financiada (venta_id) y quedan marcados con su contrato (plan_id):
--     así lo pagado de cada contrato se cuenta por su factura y no por todo lo que abona el cliente.
DROP INDEX IF EXISTS ux_cxc_planes_activo;
CREATE INDEX IF NOT EXISTS ix_cxc_planes_cliente ON cxc_planes (cliente_id, estado);

ALTER TABLE cxc_planes ADD COLUMN IF NOT EXISTS numero INTEGER;
UPDATE cxc_planes p SET numero = x.n
  FROM (SELECT id, row_number() OVER (PARTITION BY empresa_id ORDER BY creado_en, id) AS n FROM cxc_planes) x
 WHERE x.id = p.id AND p.numero IS NULL;
ALTER TABLE cxc_planes ALTER COLUMN numero SET NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS ux_cxc_planes_numero ON cxc_planes (empresa_id, numero);

-- Sin llave foránea: los movimientos viajan a las sucursales y allí no siempre está el contrato
ALTER TABLE cxc_movimientos ADD COLUMN IF NOT EXISTS plan_id UUID;
CREATE INDEX IF NOT EXISTS ix_cxc_movimientos_plan ON cxc_movimientos (plan_id) WHERE plan_id IS NOT NULL;

-- Interés de los contratos ya hechos: se pasa a su factura y se marca con su contrato.
-- Los movimientos son inmutables: el bloqueo se apaga solo para esta corrección y se vuelve a encender.
ALTER TABLE cxc_movimientos DISABLE TRIGGER tr_cxc_inmutable;
UPDATE cxc_movimientos m SET plan_id = p.id, venta_id = COALESCE(m.venta_id, p.venta_id)
  FROM cxc_planes p
 WHERE m.cliente_id = p.cliente_id AND m.tipo = 'AJUSTE' AND m.plan_id IS NULL AND m.monto > 0
   AND m.notas LIKE 'Interés del plan «' || p.nombre || '»%'
   AND abs(extract(epoch FROM m.creado_en - p.creado_en)) < 120;
ALTER TABLE cxc_movimientos ENABLE TRIGGER tr_cxc_inmutable;
