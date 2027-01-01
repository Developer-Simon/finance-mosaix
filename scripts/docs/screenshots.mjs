// Takes the documentation screenshots from the built desktop app.
//
// Usage: npm run build -w @mosaix/desktop && node scripts/docs/screenshots.mjs
//
// Needs the browser tooling from scripts/docs/tools.sh (Playwright in
// .cache/docs-tools). Builds nothing itself. Writes docs/images/*.png.
// Needs a display: the window is captured from the main process.
import { createRequire } from 'node:module';
import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const appDir = path.join(root, 'apps/desktop');
const rendererDir = path.join(appDir, 'out/renderer');
const imagesDir = path.join(root, 'docs/images');
const requireFromTools = createRequire(path.join(root, '.cache/docs-tools/package.json'));
const { _electron: electron } = requireFromTools('playwright');

const WIDTH = 1280;
const HEIGHT = 800;
const DEMO_PASSWORD = 'demo-password-1';
const SAMPLE_XLSX = path.join(root, 'packages/core/test/fixtures/SampleEN.xlsx');
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** Switches the app and the page to a colour scheme. */
async function setScheme(app, scheme) {
  await app.evaluate(({ nativeTheme }, source) => { nativeTheme.themeSource = source; }, scheme);
  await (await app.firstWindow()).emulateMedia({ colorScheme: scheme });
}

/** Captures the window from the main process once it has painted the current state. */
async function capture(app, file) {
  await app.evaluate(({ BrowserWindow }) => {
    const win = BrowserWindow.getAllWindows()[0];
    win.show();
    win.focus();
    win.webContents.invalidate();
  });
  await wait(300);
  const png = await app.evaluate(async ({ BrowserWindow }) => {
    const image = await BrowserWindow.getAllWindows()[0].webContents.capturePage();
    return image.toPNG().toString('base64');
  });
  fs.writeFileSync(path.join(imagesDir, file), Buffer.from(png, 'base64'));
}

/** Writes <name>.png and <name>-dark.png; the docs show the one that matches their theme. */
async function shot(app, name) {
  await wait(1200); // charts finish their entrance animation
  await capture(app, `${name}.png`);
  await setScheme(app, 'dark');
  await wait(800);
  await capture(app, `${name}-dark.png`);
  await setScheme(app, 'light');
  await wait(300);
  console.log(`shot ${name}`);
}

/** Starts the built app on a data directory and returns the app and its first page. */
async function launch(dataDir) {
  const app = await electron.launch({
    args: [path.join(appDir, 'out/main/index.js')],
    cwd: appDir,
    env: { ...process.env, MOSAIX_DATA_DIR: dataDir, MOSAIX_STATIC_DIR: rendererDir },
    timeout: 60000,
  });
  const page = await app.firstWindow();
  await app.evaluate(({ BrowserWindow, nativeTheme }, size) => {
    nativeTheme.themeSource = 'light';
    BrowserWindow.getAllWindows()[0].setContentSize(size.width, size.height);
  }, { width: WIDTH, height: HEIGHT });
  await page.emulateMedia({ colorScheme: 'light' });
  await page.waitForLoadState('domcontentloaded');
  // The language is read at startup from localStorage: set it, then reload once.
  await page.evaluate(() => localStorage.setItem('mosaix.locale', 'en'));
  await page.reload();
  return { app, page };
}

async function pickBook(page, name) {
  await page.locator('.book-switcher > button.book').click({ force: true });
  await page.locator('.popover [role=menuitem]', { hasText: name }).click({ force: true });
}

async function goTo(page, label) {
  await page.locator('button.nav', { hasText: label }).click({ force: true });
}

/** Clicks the primary Next button once it is enabled: the import steps enable it when they are ready. */
async function clickNext(page) {
  await page.waitForFunction(() => [...document.querySelectorAll('button.btn.primary')]
    .some((b) => b.textContent === 'Next' && !b.disabled));
  await page.locator('button.btn.primary', { hasText: 'Next' }).click({ force: true });
}

const DEMO_AGENT = path.join(root, 'scripts/docs/demo-agent.mjs');

/** Starts the fake agent with the MCP entry that the desktop setup shows; it runs until killed. */
function startDemoAgent(entry) {
  const agent = spawn(process.execPath, [DEMO_AGENT, JSON.stringify(entry)], { stdio: 'inherit' });
  process.on('exit', () => agent.kill());
  return agent;
}

async function welcomeShot(demoRoot) {
  const dir = path.join(demoRoot, 'welcome');
  fs.mkdirSync(dir);
  const { app, page } = await launch(dir);
  await page.waitForSelector('.welcome h2');
  await shot(app, 'welcome');
  await app.close();
}

async function main() {
  const demoRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'mosaix-shots-'));
  const bookDir = path.join(demoRoot, 'books');
  fs.mkdirSync(imagesDir, { recursive: true });
  execFileSync('npx', ['tsx', path.join(root, 'scripts/docs/demo-book.ts'), bookDir], { cwd: root, stdio: 'inherit' });

  await welcomeShot(demoRoot);

  const { app, page } = await launch(bookDir);
  await page.waitForSelector('.book-switcher > button.book');
  await pickBook(page, 'Household');
  await page.waitForSelector('.reports, .ledger-body');
  // Fix the month, so the screenshots do not depend on the date they are taken.
  await page.locator('.month-trigger').click({ force: true });
  await page.locator('.month-grid button[aria-label^="December"]').waitFor();
  // The picker opens on the year of the selected month; step back to the year of the demo data.
  while (!(await page.locator('.month-grid button[aria-label^="December 2026"]').count())) {
    await page.locator('.date-head .date-nav').first().click({ force: true });
  }
  await page.locator('.month-grid button[aria-label^="December 2026"]').click({ force: true });
  await page.waitForFunction(() => document.querySelector('.month-trigger')?.textContent?.includes('December 2026'));
  await shot(app, 'overview');

  await goTo(page, 'Transactions');
  await page.waitForSelector('.ledger-body');
  await shot(app, 'transactions');
  await page.locator('button', { hasText: 'Manage accounts' }).click({ force: true });
  await page.getByRole('dialog').waitFor();
  await shot(app, 'accounts');
  await page.keyboard.press('Escape');
  await page.locator('.modal-scrim').waitFor({ state: 'detached' });
  await page.locator('.ledger-seg button', { hasText: 'Monthly matrix' }).click({ force: true });
  await shot(app, 'transactions-matrix');
  await page.locator('.ledger-seg button', { hasText: 'List' }).click({ force: true });

  // Split booking: filter the list to the department store booking, select its row, open the split panel.
  await page.locator('input[placeholder="Search"]').fill('Department store');
  await wait(800);
  await page.locator('.ledger-body').click({ position: { x: 400, y: 60 }, force: true });
  await page.keyboard.press('Control+Shift+A');
  await page.waitForSelector('.split-panel, [class*=split]', { timeout: 5000 }).catch(() => {});
  await shot(app, 'transactions-split');
  await page.keyboard.press('Escape');
  await page.locator('input[placeholder="Search"]').fill('');
  await wait(500);

  await goTo(page, 'Trend');
  await page.waitForSelector('.reports');
  await page.locator('.segmented[aria-label="Period"] button', { hasText: 'Calendar year' }).click({ force: true });
  await shot(app, 'trend');

  await goTo(page, 'Net worth');
  await page.waitForSelector('.wl-stage');
  await shot(app, 'wealth');

  await goTo(page, 'Cash flow');
  await page.waitForSelector('.reports');
  await shot(app, 'cash-flow');

  await goTo(page, 'Categories');
  await page.waitForSelector('.content');
  await shot(app, 'categories');

  await goTo(page, 'Create Excel');
  await page.waitForSelector('.export-card, .content');
  await shot(app, 'export');

  // The statement imports and the balances come last: they change the stands of the Household book.
  await goTo(page, 'Balances');
  await page.waitForSelector('.balances-table');
  await shot(app, 'balances');

  // Savings & deposits: the hero, one deposit sheet, then the split dialog of the portal deposit.
  await goTo(page, 'Savings & deposits');
  await page.waitForSelector('.dep-hero');
  await shot(app, 'deposits');
  await page.locator('.dep-row', { hasText: 'City Savings 12 months' }).click({ force: true });
  await page.waitForSelector('.dep-sheet.on');
  await shot(app, 'deposits-sheet');
  await page.locator('.dep-sheet.on .dep-sheet-close').click({ force: true });

  await page.locator('.dep-row', { hasText: 'Deposit portal' }).click({ force: true });
  await page.locator('.dep-sheet.on button', { hasText: 'Split …' }).click({ force: true });
  const contract = page.getByRole('group', { name: 'Contract 2' });
  await contract.getByLabel('Name', { exact: true }).fill('Portal bank 24 months');
  await contract.getByLabel(/^(Amount in €|Starting capital)$/).fill('20000');
  await contract.getByLabel('Interest rate in % per year').fill('2.6');
  await contract.getByLabel('Start', { exact: true }).fill('2025-12-01');
  await contract.getByLabel(/^Term in months/).fill('24');
  await page.waitForSelector('.dep-split-total');
  await shot(app, 'deposits-split');
  await page.locator('.dep-dialog button', { hasText: 'Cancel' }).click({ force: true });
  await page.locator('.dep-sheet.on .dep-sheet-close').click({ force: true });

  // Portfolio: the area, then one security in the sheet.
  await goTo(page, 'Portfolio');
  await page.waitForSelector('.pf-positions');
  await shot(app, 'portfolio');
  await page.locator('.pf-positions .pf-name', { hasText: 'World ETF' }).first().click({ force: true });
  await page.waitForSelector('.dep-sheet.on');
  await shot(app, 'portfolio-sheet');
  await page.locator('.dep-sheet.on .dep-sheet-close').click({ force: true });

  // Raisin confirmations: two PDFs reviewed, not imported. Another menu item afterwards.
  const raisin = path.join(root, 'packages/core/test/fixtures/statements/raisin');
  await goTo(page, 'Import');
  await page.locator('.import-hub').waitFor();
  await shot(app, 'import');
  await page.locator('.import-hub input[type=file]').setInputFiles([
    path.join(raisin, 'einlage-60-ok.pdf'),
    path.join(raisin, 'einlage-12-ok.pdf'),
  ]);
  await clickNext(page);
  await page.waitForSelector('.confirmation-review');
  const bankCard = page.locator('.confirmation-card', { hasText: 'Beispiel Bank' });
  await bankCard.locator('button[aria-haspopup="listbox"]').first().click({ force: true });
  // The deposit is listed twice, under "Complete an existing one" and under "Part of"; the last one is "Part of".
  await bankCard.getByRole('option', { name: 'Deposit portal' }).last().click({ force: true });
  await bankCard.getByLabel('Name', { exact: true }).fill('Beispiel Bank 60 months');
  await bankCard.locator('button[aria-haspopup="listbox"][aria-label^="Interest:"]').click({ force: true });
  await bankCard.getByRole('option', { name: 'at the end of the term', exact: true }).click({ force: true });
  const newCard = page.locator('.confirmation-card', { hasText: 'Muster Bank' });
  await newCard.locator('button[aria-haspopup="listbox"]').first().click({ force: true });
  await newCard.getByRole('option', { name: 'New deposit', exact: true }).click({ force: true });
  await newCard.getByLabel('Name', { exact: true }).fill('Muster Bank 12 months');
  await shot(app, 'confirmations-review');
  await goTo(page, 'Balances');
  await page.waitForSelector('.balances-table');

  // Broker documents: purchase, sale and depot statement of the invented fixtures, reviewed but not imported.
  const broker = path.join(root, 'packages/core/test/fixtures/statements/trade-republic');
  await goTo(page, 'Import');
  await page.locator('.import-hub input[type=file]').setInputFiles(
    ['kauf-2025-06.pdf', 'verkauf-2025-09.pdf', 'depotauszug-2020-03.pdf'].map((file) => path.join(broker, file)),
  );
  await clickNext(page);
  await page.locator('.document-depots').waitFor();
  await clickNext(page);
  await page.waitForSelector('.document-entries');
  await page.locator('.document-entries button', { hasText: 'Expand all' }).click({ force: true });
  await shot(app, 'documents-review');
  await goTo(page, 'Balances');
  await page.waitForSelector('.balances-table');

  const statements = path.join(root, 'packages/core/test/fixtures/statements');
  await goTo(page, 'Import');
  await page.locator('.import-hub input[type=file]').setInputFiles(path.join(statements, 'comdirect/finanzreport-2025-03-ok.pdf'));
  await clickNext(page);
  await clickNext(page);
  await page.locator('.commit-go').click({ force: true });
  await page.waitForSelector('.import-done');

  // A second statement, reviewed but not imported. Another menu item first, so the import starts afresh.
  await goTo(page, 'Balances');
  await page.waitForSelector('.balances-table');
  await goTo(page, 'Import');
  await page.locator('.import-hub input[type=file]').setInputFiles(path.join(statements, 'comdirect/finanzreport-2025-04-ok.pdf'));
  await clickNext(page);
  await page.waitForSelector('.statement-review');
  await shot(app, 'statements-review');

  // Assistant: switch it on, show the setup with Claude collapsed, then connect a fake agent through the desktop app entry.
  await page.locator('button.assistant-toggle').click({ force: true });
  await page.locator('button.btn.primary', { hasText: 'Switch on' }).click({ force: true });
  const claude = 'as-program-claude';
  await page.locator(`button[aria-controls="${claude}"]`).click({ force: true });
  await page.waitForSelector(`#${claude}[aria-hidden="true"]`);
  await shot(app, 'assistant-setup');

  await page.locator(`button[aria-controls="${claude}"]`).click({ force: true });
  await page.waitForSelector(`#${claude}[aria-hidden="false"]`);
  await page.locator(`#${claude} .segmented button`, { hasText: 'Desktop app' }).click({ force: true });
  const config = JSON.parse(await page.locator(`#${claude} .as-way .as-cmd code`).first().textContent());
  const agent = startDemoAgent(config.mcpServers['finance-mosaix']);
  await page.waitForSelector('.as-status.on');

  // The suggestion request fills the message; sending it asks for consent first.
  await page.locator('.statement-review-head button', { hasText: 'Suggestion for' }).click({ force: true });
  await page.locator('button.as-send').click({ force: true });
  await page.locator('.as-scope-pop button.btn.primary', { hasText: 'Release and send' }).waitFor();
  await shot(app, 'assistant-scope');
  await page.locator('.as-scope-pop button.btn.primary', { hasText: 'Release and send' }).click({ force: true });
  await page.getByText('Nothing is booked yet.').waitFor({ timeout: 60000 });
  await shot(app, 'assistant');

  // Stop the agent, switch the assistant off, close the panel.
  agent.kill();
  await page.locator('button[aria-label="Settings"]').click({ force: true });
  await page.getByRole('switch', { name: 'Assistant', exact: true }).click({ force: true });
  await page.keyboard.press('Escape');
  await page.locator('button[aria-label="Close assistant"]').click({ force: true });

  await goTo(page, 'Categories');
  await page.waitForSelector('.content');
  await page.locator('.segmented button', { hasText: 'Rules' }).click({ force: true });
  await page.getByText('Defined', { exact: true }).first().waitFor();
  await shot(app, 'rules');

  // Lock screen of the encrypted book, then unlock it again.
  await pickBook(page, 'Savings plan');
  await page.waitForSelector('.lockscreen input[type=password]');
  await shot(app, 'unlock');
  await page.locator('.lockscreen input[type=password]').fill(DEMO_PASSWORD);
  await page.locator('.lockscreen button[type=submit]').click();
  await page.waitForSelector('.book-switcher');

  // Excel import into a freshly created book.
  await page.locator('.book-switcher > button.book').click({ force: true });
  await page.locator('.popover [role=menuitem]', { hasText: 'New budget book' }).click({ force: true });
  await page.getByLabel('Name', { exact: true }).fill('Imported');
  await page.locator('button.btn.primary', { hasText: 'Create budget book' }).click({ force: true });
  // The dialog fades out and blocks the sidebar until it is gone.
  await page.locator('.modal-scrim').waitFor({ state: 'detached' });
  await goTo(page, 'Import');
  await page.locator('.import-hub input[type=file]').setInputFiles(SAMPLE_XLSX);
  await page.locator('button.btn.primary', { hasText: 'Next' }).waitFor();
  await page.locator('button.btn.primary', { hasText: 'Next' }).click({ force: true });
  await page.evaluate(() => document.querySelectorAll('*').forEach((el) => { el.scrollTop = 0; }));
  await shot(app, 'import-review');

  await app.close();
  fs.rmSync(demoRoot, { recursive: true, force: true });
  console.log('screenshots written to', imagesDir);
}

await main();
