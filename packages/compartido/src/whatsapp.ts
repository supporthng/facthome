/**
 * Mensajes por WhatsApp sin contratar nada: se abre WhatsApp (en el teléfono o en WhatsApp Web) con el número y el texto ya escritos,
 * y la persona solo toca «Enviar». Los números de RD de 10 dígitos (809, 829, 849) llevan el 1 del país delante.
 */
export function numeroWhatsApp(telefono: string | null | undefined): string | null {
  const d = (telefono ?? "").replace(/\D/g, "");
  if (d.length === 10 && /^(809|829|849)/.test(d)) return `1${d}`;
  if (d.length === 11 && d.startsWith("1")) return d;
  if (d.length >= 11 && d.length <= 15) return d; // ya trae el código del país
  return null;
}
export function enlaceWhatsApp(telefono: string | null | undefined, texto: string): string | null {
  const n = numeroWhatsApp(telefono);
  return n ? `https://wa.me/${n}?text=${encodeURIComponent(texto)}` : null;
}
const rd = (v: string | number) => `RD$ ${Number(v).toLocaleString("es-DO", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const dia = (f: string) => new Date(f + "T12:00:00").toLocaleDateString("es-DO", { weekday: "long", day: "numeric", month: "long" });
const primerNombre = (n: string) => n.trim().split(/\s+/)[0] ?? n;

/** Recordatorio de cuota: si tiene cuotas vencidas se lo dice; si no, le recuerda la próxima */
export function textoRecordatorio(p: { empresa: string; cliente: string; contrato: string; vencido: string | number; cuotasVencidas: number; diasAtraso: number;
  proxima: { vence: string; monto: string } | null; moraPorCobrar?: string | number }): string {
  const hola = `Saludos, ${primerNombre(p.cliente)}. Le escribimos de ${p.empresa} sobre su contrato ${p.contrato}.`;
  if (Number(p.vencido) > 0) {
    const mora = Number(p.moraPorCobrar ?? 0) > 0 ? ` Lleva ${rd(p.moraPorCobrar!)} de recargo por atraso, que sigue subiendo.` : "";
    return `${hola} Tiene ${p.cuotasVencidas === 1 ? "una cuota vencida" : `${p.cuotasVencidas} cuotas vencidas`} por ${rd(p.vencido)} (${p.diasAtraso} días de atraso).${mora} Por favor, pase a pagar o avísenos cuándo puede hacerlo. ¡Gracias!`;
  }
  if (p.proxima) return `${hola} Le recordamos que su próxima cuota de ${rd(p.proxima.monto)} vence el ${dia(p.proxima.vence)}. ¡Gracias por estar al día!`;
  return `${hola} ¡Gracias por estar al día!`;
}
