// Visual check of the built documentation site. Not part of CI.
//
// Usage: node scripts/docs/visual-check.mjs [base-url]
//   base-url defaults to http://127.0.0.1:4000/finance-mosaix/
// Serve the site first (scripts/docs/build-local.sh --serve). Writes screenshots
// to .cache/docs-visual/ and exits 1 if any expectation fails.
import { createRequire } from "node:module";
import { mkdirSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const requireFromTools = createRequire(path.join(root, ".cache/docs-tools/package.json"));
const { chromium } = requireFromTools("playwright");

const base = process.argv[2] || "http://127.0.0.1:4000/finance-mosaix/";
const out = path.join(root, ".cache/docs-visual");
mkdirSync(out, { recursive: true });

const pages = ["", "using/transactions.html", "developing/architecture.html"];
const widths = [390, 1024, 1440];
const schemes = ["light", "dark"];
const failures = [];
const fail = (msg) => { failures.push(msg); console.error("FAIL:", msg); };

const browser = await chromium.launch();

for (const scheme of schemes) {
  for (const width of widths) {
    const ctx = await browser.newContext({ viewport: { width, height: 900 }, colorScheme: scheme });
    // The site stores the chosen theme in localStorage; set it to the scheme under test.
    await ctx.addInitScript((mode) => {
      try { localStorage.setItem("mosaix-docs-theme", mode); } catch (e) { /* ignore */ }
    }, scheme);
    const page = await ctx.newPage();
    const errors = [];
    page.on("pageerror", (e) => errors.push(e.message));
    page.on("console", (m) => { if (m.type() === "error") errors.push(m.text()); });

    for (const p of pages) {
      const tag = `${p || "index"} @${width} ${scheme}`;
      const res = await page.goto(base + p, { waitUntil: "networkidle" });
      if (!res || !res.ok()) { fail(`${tag}: HTTP ${res ? res.status() : "no response"}`); continue; }

      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
      if (overflow > 0) fail(`${tag}: page scrolls horizontally by ${overflow}px`);

      const theme = await page.evaluate(() => document.documentElement.dataset.theme);
      if (theme !== scheme) fail(`${tag}: theme is ${theme}, expected ${scheme}`);

      // The lightbox image has no src until it opens, so skip images without one.
      const broken = await page.evaluate(() => [...document.images]
        .filter((img) => img.getAttribute("src") && (!img.complete || img.naturalWidth === 0))
        .map((img) => img.getAttribute("src")));
      if (broken.length) fail(`${tag}: images not loaded: ${broken.join(", ")}`);

      const mermaidRaw = await page.locator("pre.mermaid:not(:has(svg))").count();
      if (mermaidRaw) fail(`${tag}: ${mermaidRaw} mermaid diagram(s) not rendered`);

      if (width < 900) {
        // Below 900 px the sidebar is off screen until the navigation button opens it.
        const toggle = page.locator("#nav-toggle");
        if (!(await toggle.isVisible())) fail(`${tag}: navigation button not visible`);
        await toggle.click();
        await page.waitForTimeout(400); // sidebar transition
        const opened = await page.evaluate(() => document.body.classList.contains("nav-open"));
        if (!opened) fail(`${tag}: navigation button does not open the sidebar`);
        const sidebarX = await page.evaluate(() => document.querySelector(".sidebar").getBoundingClientRect().left);
        if (sidebarX < -1) fail(`${tag}: sidebar still off screen after opening (left ${sidebarX})`);
        await page.screenshot({ path: path.join(out, `${(p || "index").replace(/\W+/g, "_")}-${width}-${scheme}-nav.png`) });
        await page.keyboard.press("Escape");
        await page.evaluate(() => document.body.classList.remove("nav-open"));
      }

      const name = `${(p || "index").replace(/\W+/g, "_")}-${width}-${scheme}.png`;
      await page.screenshot({ path: path.join(out, name), fullPage: false });
      console.log(`ok ${tag}`);
    }

    // Each context reports errors once, so check them after its pages.
    if (errors.length) fail(`@${width} ${scheme}: console errors: ${errors.join(" | ")}`);
    await ctx.close();
  }
}

await browser.close();
if (failures.length) {
  console.error(`${failures.length} failure(s)`);
  process.exit(1);
}
console.log(`PASS: visual check, screenshots in ${out}`);
