-- 0197 · Cómo aplica la empresa el abono a capital: lo normal es que la cuota quede fija y se acorte el plazo.
--   PLAZO (por defecto): cuota fija, termina antes · CUOTA: mismo plazo, cuota más baja · ELEGIR: se decide en cada abono.
ALTER TABLE credito_config ADD COLUMN IF NOT EXISTS abono_capital_modo VARCHAR(8) NOT NULL DEFAULT 'PLAZO'
    CHECK (abono_capital_modo IN ('PLAZO','CUOTA','ELEGIR'));
