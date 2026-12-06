-- 0188 · Recorte: fuera las ofertas (porcentaje, precio especial, lleva y paga, por volumen, paquetes, con tope)
-- y los cupones. Eran del supermercado de FactPOS. El descuento de cada venta ya registrada se conserva en
-- venta_items.descuento (y en el total); solo se pierde de qué oferta o cupón venía.

-- Reportes y vistas de ofertas y cupones
DROP VIEW IF EXISTS rpt_ofertas_vendidas;
DROP VIEW IF EXISTS v_oferta_vendidas;
DROP VIEW IF EXISTS rpt_ofertas;
DROP VIEW IF EXISTS rpt_cupones;

-- Lo que cada línea de venta guardaba de la oferta o del cupón
ALTER TABLE venta_items DROP COLUMN IF EXISTS oferta_id;
ALTER TABLE venta_items DROP COLUMN IF EXISTS descuento_oferta;
ALTER TABLE venta_items DROP COLUMN IF EXISTS descuento_cupon;
ALTER TABLE venta_items DROP COLUMN IF EXISTS unidades_oferta;

DROP TABLE IF EXISTS cupon_usos;
DROP TABLE IF EXISTS cupones;
DROP TABLE IF EXISTS oferta_alcance;
DROP TABLE IF EXISTS ofertas;

-- Verificador: ya no hay ofertas que mostrar
UPDATE configuracion_marca SET verificador = verificador - 'mostrarOfertas' - 'segundosOferta'
 WHERE verificador ?| ARRAY['mostrarOfertas', 'segundosOferta'];

-- Planes del portal: quitar la función de la lista que ve el cliente
UPDATE portal_planes SET funciones = ARRAY(SELECT f FROM unnest(funciones) AS f WHERE f NOT ILIKE 'Ofertas y cupones%')
 WHERE EXISTS (SELECT 1 FROM unnest(funciones) AS f WHERE f ILIKE 'Ofertas y cupones%');
