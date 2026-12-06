-- 0187 · Recorte: fuera Delivery (pedidos a domicilio con cobro contra entrega y liquidación del repartidor).
-- Las entregas programadas de la mueblería se quedan, con sus choferes (tabla repartidores).
-- La forma de pago DELIVERY y el movimiento LIQUIDACION_DELIVERY siguen permitidos en la base solo para no
-- tocar ventas y movimientos de caja ya registrados; el programa ya no los crea.

DROP VIEW IF EXISTS rpt_delivery;
DROP VIEW IF EXISTS rpt_delivery_pendiente;
DROP TABLE IF EXISTS pedidos_delivery;

UPDATE configuracion_sucursal SET modulos = modulos - 'delivery' WHERE modulos ? 'delivery';
