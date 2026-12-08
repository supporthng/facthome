/**
 * Símbolo de FactHome: la F de Factura cuyo trazo superior se dobla en el techo de una casa.
 * El brazo del medio va en color (miel): la cuota que avanza. Cuando el cliente tiene su
 * marca, ese brazo toma su color principal.
 */
const MARINO = "#0F2744";
const CREMA = "#F7F0E6";
const MIEL = "#E9A23B";

export function SimboloFactHome({ tamano = 32, color, fondo = false }: { tamano?: number; color?: string; fondo?: boolean }) {
  // En tamaños chicos el trazo engorda para que siga leyéndose.
  // Sin fondo propio, el trazo toma el color del texto: azul marino en tema claro, claro en oscuro.
  const grosor = tamano <= 40 ? 60 : 46;
  return (
    <svg width={tamano} height={tamano} viewBox="0 0 512 512" role="img" aria-label="FactHome">
      {fondo && <rect width="512" height="512" rx="116" fill={MARINO} />}
      <path d="M156 402 V202 L256 118 L356 202" fill="none" stroke={fondo ? CREMA : "var(--texto, #0F2744)"} strokeWidth={grosor} strokeLinecap="round" strokeLinejoin="round" />
      <path d="M156 292 H272" fill="none" stroke={color ?? MIEL} strokeWidth={grosor} strokeLinecap="round" />
    </svg>
  );
}
