// Capturas de pantalla con datos de prueba (rama temporal, no se fusiona).
import { chromium } from "playwright";
const base = "http://localhost:3000";
const salida = "capturas";
const espera = (ms) => new Promise((r) => setTimeout(r, ms));
const navegador = await chromium.launch();
async function foto(page, nombre) { await espera(1200); await page.screenshot({ path: `${salida}/${nombre}.png` }); console.log("foto", nombre); }
async function intentar(f) { try { await f(); return true; } catch (e) { console.log("  (no se pudo:", e.message.split("\n")[0], ")"); return false; } }

for (const tema of ["claro", "oscuro"]) {
  // Administración
  const ctx = await navegador.newContext({ viewport: { width: 1440, height: 900 }, colorScheme: tema === "oscuro" ? "dark" : "light", locale: "es-DO" });
  const page = await ctx.newPage();
  await page.goto(`${base}/admin/`, { waitUntil: "networkidle" });
  await foto(page, `admin-${tema}-1-ingreso`);
  await intentar(async () => {
    await page.locator('input[autocomplete="username"]').fill("admin", { timeout: 5000 });
    await page.locator('input[type="password"]').fill("admin1234");
    await page.getByRole("button", { name: "Entrar" }).click();
    await page.waitForLoadState("networkidle"); await espera(2500);
  });
  await foto(page, `admin-${tema}-2-inicio`);
  for (const [n, texto] of [["3-productos", /Productos|Inventario/], ["4-ventas", /Ventas|Facturas/]]) {
    if (await intentar(async () => { await page.getByRole("link", { name: texto }).first().click({ timeout: 4000 }); }) ||
        await intentar(async () => { await page.getByRole("button", { name: texto }).first().click({ timeout: 4000 }); })) {
      await page.waitForLoadState("networkidle"); await foto(page, `admin-${tema}-${n}`);
    }
  }
  await ctx.close();

  // Caja (terminal)
  const ctx2 = await navegador.newContext({ viewport: { width: 1366, height: 768 }, locale: "es-DO" });
  const t = await ctx2.newPage();
  if (tema === "oscuro") await t.addInitScript(() => { new MutationObserver(() => { document.documentElement.dataset.tema = "oscuro"; }).observe(document.documentElement, { attributes: true }); document.documentElement.dataset.tema = "oscuro"; });
  await t.goto(`${base}/terminal/`, { waitUntil: "networkidle" });
  for (let paso = 1; paso <= 6; paso++) {
    await foto(t, `caja-${tema}-${paso}`);
    const hecho =
      await intentar(async () => { await t.locator("button.opcion:not([disabled])").first().click({ timeout: 2500 }); }) ||
      await intentar(async () => { const i = t.locator('input[type="password"], input[inputmode="numeric"]').first(); await i.fill("1111", { timeout: 2500 }); await i.press("Enter"); }) ||
      await intentar(async () => { await t.getByRole("button", { name: /Abrir|Continuar|Empezar|Entrar|Aceptar|Vender/ }).first().click({ timeout: 2500 }); });
    if (!hecho) break;
    await t.waitForLoadState("networkidle");
  }
  await ctx2.close();
}
await navegador.close();
