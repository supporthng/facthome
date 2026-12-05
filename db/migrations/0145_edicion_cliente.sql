-- Edición de FactHome por tipo de negocio (FactHome Mueblería, Bar y Restaurante, Abarrotes, Licorería, Supermercado).
-- Es el nombre comercial del cliente en el portal; viaja en su licencia. NULL = FactHome estándar.
ALTER TABLE portal_clientes ADD COLUMN IF NOT EXISTS edicion TEXT;
