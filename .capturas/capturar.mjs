// Capturas de la pantalla de venta con datos de prueba (rama temporal, no se fusiona).
import { chromium } from "playwright";
const base = "http://localhost:3000";
const espera = (ms) => new Promise((r) => setTimeout(r, ms));
const navegador = await chromium.launch();
async function foto(p, n) { await espera(1500); await p.screenshot({ path: `capturas/${n}.png` }); console.log("foto", n); }
async function intentar(nombre, f) { try { await f(); console.log("ok:", nombre); return true; } catch (e) { console.log("no:", nombre, e.message.split("\n")[0]); return false; } }
const codigos = ["7460001000017", "7460002000016", "7460002000016", "7460003000015", "7460003000015", "7460004000014"];

for (const tema of ["claro", "oscuro"]) {
  const ctx = await navegador.newContext({ viewport: { width: 1366, height: 768 }, locale: "es-DO" });
  const p = await ctx.newPage();
  await p.addInitScript((t) => { try { localStorage.setItem("facthome.tema", t); } catch {} }, tema);
  await p.goto(`${base}/terminal/`, { waitUntil: "networkidle" }); await espera(1500);
  for (let paso = 0; paso < 8; paso++) {
    await espera(1500);
    if (await p.locator('input[placeholder^="Escanee o escriba código"]').count()) { console.log("en la venta"); break; }
    if (await p.getByRole("button", { name: "Abrir turno", exact: true }).count()) {
      await intentar("abrir turno", () => p.getByRole("button", { name: "Abrir turno", exact: true }).click({ timeout: 4000 })); continue;
    }
    if (await p.getByText("Escriba su PIN").count()) {
      await intentar("PIN", async () => { const i = p.locator("input").first(); await i.fill("1111", { timeout: 3000 }); await i.press("Enter"); }); continue;
    }
    const opciones = p.locator("button.opcion:not([disabled])");
    const n = await opciones.count();
    if (n) { await intentar("opción", () => opciones.nth(tema === "oscuro" && n > 1 ? 1 : 0).click({ timeout: 3000 })); continue; }
    console.log("pantalla desconocida"); await foto(p, `venta-${tema}-paso-${paso}`); break;
  }
  await p.waitForLoadState("networkidle"); await espera(2000);
  await foto(p, `venta-${tema}-1-vacia`);
  const entrada = p.locator('input[placeholder^="Escanee o escriba código"]');
  for (const c of codigos) {
    await intentar("código " + c, async () => { await entrada.fill(c, { timeout: 3000 }); await entrada.press("Enter"); }); await espera(800);
  }
  await foto(p, `venta-${tema}-2-productos`);
  if (await intentar("cobrar", () => p.locator("button.boton.cobrar").first().click({ timeout: 4000 }))) {
    await foto(p, `venta-${tema}-3-cobro`);
  }
  await ctx.close();
}
await navegador.close();
