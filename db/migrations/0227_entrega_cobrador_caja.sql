-- 0227 · La caja recibe el dinero de los cobradores de calle
--   · movimientos_caja: tipo nuevo ENTREGA_COBRADOR (entra a la gaveta y al cuadre del turno, como un abono en efectivo).
--   · cobranza_entregas: en qué turno y con qué movimiento de caja se recibió (la entrega hecha en la oficina no tiene turno).
ALTER TABLE movimientos_caja DROP CONSTRAINT IF EXISTS movimientos_caja_tipo_check;
ALTER TABLE movimientos_caja ADD CONSTRAINT movimientos_caja_tipo_check
    CHECK (tipo IN ('RETIRO','DEPOSITO','GASTO','ABONO_CLIENTE','APERTURA_GAVETA','LIQUIDACION_DELIVERY','ENTREGA_COBRADOR'));

ALTER TABLE cobranza_entregas ADD COLUMN IF NOT EXISTS turno_id UUID REFERENCES turnos(id);
ALTER TABLE cobranza_entregas ADD COLUMN IF NOT EXISTS movimiento_id UUID REFERENCES movimientos_caja(id);
ALTER TABLE cobranza_entregas ADD COLUMN IF NOT EXISTS esperado NUMERIC(14,2);

-- Solo el efectivo entra o sale de la gaveta (se agrega la entrega del cobrador a las entradas)
CREATE OR REPLACE VIEW rpt_cuadre_turno AS
SELECT t.id AS turno_id, t.sucursal_id, t.caja_id, t.usuario_id, t.abierto_en, t.cerrado_en,
       t.fondo_inicial,
       COALESCE((SELECT SUM(CASE WHEN v.tipo_documento = 'E34' THEN -pg.monto ELSE pg.monto END)
                 FROM ventas v JOIN venta_pagos pg ON pg.venta_id = v.id
                 WHERE v.turno_id = t.id AND pg.forma_pago = 'EFECTIVO'), 0)       AS ventas_efectivo,
       COALESCE((SELECT SUM(m.monto) FROM movimientos_caja m
                 WHERE m.turno_id = t.id AND m.forma_pago = 'EFECTIVO'
                   AND m.tipo IN ('DEPOSITO','ABONO_CLIENTE','LIQUIDACION_DELIVERY','ENTREGA_COBRADOR')), 0) AS entradas,
       COALESCE((SELECT SUM(m.monto) FROM movimientos_caja m
                 WHERE m.turno_id = t.id AND m.tipo IN ('RETIRO','GASTO')), 0)          AS salidas
FROM turnos t;
