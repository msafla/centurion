import { mkdirSync } from 'node:fs';
import { chromium } from '@playwright/test';

const outDir = process.env.CAPTURE_DIR ?? 'docs/screenshots';
mkdirSync(outDir, { recursive: true });

const browser = await chromium.launch();
// SCALE=2 produces sharper images (for slides or social posts).
const deviceScaleFactor = Number(process.env.SCALE ?? 1);
const page = await browser.newPage({ viewport: { width: 1440, height: 1000 }, deviceScaleFactor });
const base = 'http://127.0.0.1:4317';

async function shot(name, path, waitFor) {
  await page.goto(`${base}${path}`);
  if (waitFor) await page.getByRole('heading', { name: waitFor }).waitFor();
  await page.waitForTimeout(400);
  await page.screenshot({ path: `${outDir}/${name}.png`, fullPage: false });
  console.log('captured', name);
}

await shot('synthese', '/', /Synthèse/);
await shot('recherche', '/search', /Recherche globale/);
await page.getByRole('textbox', { name: 'Recherche' }).fill('ACC');
await page.locator('tbody tr').first().waitFor();
await page.waitForTimeout(300);
await page.screenshot({ path: `${outDir}/recherche.png` });
await shot('plan-annuel', '/plan', /Plan annuel/);
await shot('tendances', '/trends', /Tendances/);
await shot('referentiels', '/references', /Référentiels/);
await shot('archives', '/archived', /Contrôles archivés/);
await shot('reporting', '/reporting', /Reporting/);
await shot('import', '/import', /Import/);
await shot('parametres', '/settings', /Paramètres/);

const plans = await (await page.request.get(`${base}/api/v1/plans`)).json();
const planId = plans.items[0].id;
const controls = await (await page.request.get(`${base}/api/v1/plans/${planId}/controls`)).json();
const controlId = controls.items[0].id;
await shot('fiche-controle', `/control/${controlId}`, /—/);

// Défilement du plan annuel : en-tête de page et en-tête de tableau restent visibles.
await page.goto(`${base}/plan`);
await page.getByRole('heading', { name: /Plan annuel/ }).waitFor();
await page.locator('tbody tr').nth(15).waitFor();
await page.evaluate(() => window.scrollTo({ top: 200, behavior: 'instant' }));
await page
  .locator('table')
  .first()
  .evaluate((table) => {
    if (table.parentElement) table.parentElement.scrollTop = 420;
  });
await page.waitForTimeout(400);
await page.screenshot({ path: `${outDir}/plan-annuel-defilement.png` });
console.log('captured plan-annuel-defilement');

// Dialogue de création : fond flouté derrière la fenêtre.
await page.goto(`${base}/plan`);
await page.getByRole('button', { name: 'Nouveau contrôle' }).click();
await page.getByRole('dialog').waitFor();
await page.waitForTimeout(400);
await page.screenshot({ path: `${outDir}/dialogue.png` });
console.log('captured dialogue');

// Affichage mobile.
const mobile = await browser.newPage({
  viewport: { width: 390, height: 844 },
  deviceScaleFactor: 2,
});
await mobile.goto(`${base}/`);
await mobile.getByRole('heading', { name: /Synthèse/ }).waitFor();
await mobile.waitForTimeout(400);
await mobile.screenshot({ path: `${outDir}/mobile-synthese.png` });
console.log('captured mobile-synthese');

await browser.close();
