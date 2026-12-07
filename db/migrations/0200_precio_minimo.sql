-- 0200 · Precio mínimo y descuento máximo con autorización (punto 4c)
--   Los límites ya están en la ficha de mueblería (producto_mueble.precio_minimo y descuento_max_pct). Desde ahora se respetan:
--   bajar de ahí (con descuento o precio libre) pide el permiso «venta.bajo_minimo» o el PIN de un supervisor que lo tenga.
--   La venta enviada a caja guarda quién lo autorizó, para que la caja no lo pida otra vez.
ALTER TABLE ventas_por_cobrar ADD COLUMN IF NOT EXISTS minimo_autorizado_por UUID REFERENCES usuarios(id);
