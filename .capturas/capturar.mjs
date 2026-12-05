// Capturas de la pantalla de ventas de la administración (rama temporal, no se fusiona).
import { chromium } from "playwright";
const base = "http://localhost:3000";
const espera = (ms) => new Promise((r) => setTimeout(r, ms));
const navegador = await chromium.launch();
async function foto(p, n, completa = false) { await espera(1500); await p.screenshot({ path: `capturas/${n}.png`, fullPage: completa }); console.log("foto", n); }
async function intentar(nombre, f) { try { await f(); console.log("ok:", nombre); return true; } catch (e) { console.log("no:", nombre, e.message.split("\n")[0]); return false; } }

// Primero se abre el turno de la Caja 1 (así la venta tiene precios y una caja a la que enviarse)
{
  const ctx = await navegador.newContext({ viewport: { width: 1366, height: 768 }, locale: "es-DO" });
  const c = await ctx.newPage();
  await c.goto(`${base}/terminal/`, { waitUntil: "networkidle" });
  for (let paso = 0; paso < 8; paso++) {
    await espera(1500);
    if (await c.locator('input[placeholder^="Escanee o escriba código"]').count()) { console.log("turno abierto"); break; }
    if (await c.getByRole("button", { name: "Abrir turno", exact: true }).count()) { await intentar("abrir turno", () => c.getByRole("button", { name: "Abrir turno", exact: true }).click({ timeout: 4000 })); continue; }
    if (await c.getByText("Escriba su PIN").count()) { await intentar("PIN", async () => { const i = c.locator("input").first(); await i.fill("1111", { timeout: 3000 }); await i.press("Enter"); }); continue; }
    const o = c.locator("button.opcion:not([disabled])");
    if (await o.count()) { await intentar("opción", () => o.first().click({ timeout: 3000 })); continue; }
    break;
  }
  await ctx.close();
}

for (const tema of ["claro", "oscuro"]) {
  const ctx = await navegador.newContext({ viewport: { width: 1440, height: 900 }, colorScheme: tema === "oscuro" ? "dark" : "light", locale: "es-DO" });
  const p = await ctx.newPage();
  await p.goto(`${base}/admin/`, { waitUntil: "networkidle" });
  await p.locator('input[autocomplete="username"]').fill("admin");
  await p.locator('input[type="password"]').fill("admin1234");
  await p.getByRole("button", { name: "Entrar" }).click();
  await p.waitForLoadState("networkidle"); await espera(2500);

  // Vender (vendedor: arma la venta y la envía a caja)
  await p.goto(`${base}/admin/#vender`, { waitUntil: "networkidle" }); await espera(2500);
  await intentar("pestaña nueva venta", () => p.getByRole("button", { name: "Nueva venta", exact: true }).click({ timeout: 3000 }));
  await foto(p, `ventas-${tema}-1-vacia`);
  const buscar = p.locator('input[placeholder^="Buscar producto por nombre o SKU"]').first();
  for (const q of ["Ron añejo", "Cerveza 650", "Refresco cola", "Arroz selecto"]) {
    await intentar("producto " + q, async () => { await buscar.fill(q, { timeout: 3000 }); await espera(600); await buscar.press("Enter"); });
    await espera(1200);
  }
  await espera(2500);
  await foto(p, `ventas-${tema}-2-productos`);
  await foto(p, `ventas-${tema}-3-completa`, true);

  // Facturas › Nueva factura (mismo diseño, con la ventana de cobro si hay turno en esta PC)
  await p.goto(`${base}/admin/#facturas`, { waitUntil: "networkidle" }); await espera(2000);
  if (await intentar("nueva factura", () => p.getByRole("button", { name: /Nueva factura|Nueva venta/ }).first().click({ timeout: 4000 }))) {
    await espera(1500);
    const b2 = p.locator('input[placeholder^="Buscar producto por nombre o SKU"]').first();
    for (const q of ["Ron añejo", "Cerveza 650"]) {
      await intentar("producto " + q, async () => { await b2.fill(q, { timeout: 3000 }); await espera(600); await b2.press("Enter"); });
      await espera(1200);
    }
    await espera(2000);
    await foto(p, `factura-${tema}-1`, true);
    await intentar("condición financiamiento", () => p.getByRole("button", { name: "Financiamiento", exact: true }).click({ timeout: 3000 }));
    await espera(1500);
    await foto(p, `factura-${tema}-2-financiamiento`, true);
  }
  await ctx.close();
}
await navegador.close();
