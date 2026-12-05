-- 0181 · Color por defecto de la marca: terracota de FactHome (#b44d27) en lugar del turquesa heredado.
-- Solo cambia el valor por defecto de las filas nuevas; las marcas que ya existen no se tocan.
ALTER TABLE configuracion_marca ALTER COLUMN color_primario SET DEFAULT '#b44d27';
