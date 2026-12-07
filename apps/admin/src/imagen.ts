/** Reduce una foto (máx. `lado` px, JPEG) hasta que pese menos de `maximo` caracteres en data URL. */
export async function reducirImagen(archivo: File, lado = 1400, maximo = 300_000): Promise<string> {
  const url = URL.createObjectURL(archivo);
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    const escala = Math.min(1, lado / Math.max(img.width, img.height));
    const c = document.createElement("canvas");
    c.width = Math.max(1, Math.round(img.width * escala));
    c.height = Math.max(1, Math.round(img.height * escala));
    const ctx = c.getContext("2d")!;
    ctx.fillStyle = "#fff"; ctx.fillRect(0, 0, c.width, c.height);
    ctx.drawImage(img, 0, 0, c.width, c.height);
    for (const q of [0.85, 0.75, 0.62, 0.5, 0.4]) {
      const d = c.toDataURL("image/jpeg", q);
      if (d.length <= maximo) return d;
    }
    throw new Error("La foto sigue muy pesada: tómela más de cerca o use una más pequeña");
  } finally { URL.revokeObjectURL(url); }
}
