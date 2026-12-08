-- 0210 · Color por defecto de la marca: azul de FactHome (#1559b5) en lugar de la terracota (#b44d27).
-- Las marcas que todavía tienen la terracota por defecto pasan al azul; las que eligieron otro color no se tocan.
ALTER TABLE configuracion_marca ALTER COLUMN color_primario SET DEFAULT '#1559b5';
UPDATE configuracion_marca SET color_primario = '#1559b5' WHERE lower(color_primario) = '#b44d27';
