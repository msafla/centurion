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

// Tendances : the demo holds one fiscal year. Two closed years (2026, 2027) are
// recorded through the API, with real occurrences and outcomes, so the chart
// has something to compare. Done last: it adds plans to the demo data.
const call = (method, path, body) =>
  page.evaluate(
    async ({ method, path, body }) => {
      const response = await fetch(path, {
        method,
        headers: { 'content-type': 'application/json', 'x-centurion-request': '1' },
        body: JSON.stringify(body),
      });
      if (!response.ok)
        throw new Error(`${method} ${path}: ${response.status} ${await response.text()}`);
      return response.json();
    },
    { method, path, body },
  );
const HISTORY = {
  // One letter per occurrence, in date order: C conforme, P partiellement
  // conforme, N non conforme, X not done.
  2026: 'CPXCNCXPCCNXCPCXCNP',
  2027: 'CCPCCNCCPCXCCPCCNCX',
};
const DEFINITIONS = [
  ['ACC-01', 'Revue des accès', 'monthly', 'A.9.2'],
  ['ACC-02', 'Sauvegardes', 'quarterly', 'A.12.3'],
  ['ACC-03', 'Clôture ISAE', 'semiannual', 'ISAE-1'],
  ['ACC-04', 'Contrôle automatisé des correctifs', 'annual', 'A.12.6'],
];
const OUTCOME = { C: 'conforme', P: 'partiellement_conforme', N: 'non_conforme' };
await page.goto(`${base}/`);
for (const [year, pattern] of Object.entries(HISTORY)) {
  const plan = await call('POST', '/api/v1/plans', {
    year: Number(year),
    name: `Plan annuel ${year}`,
    perimeter: '',
  });
  for (const [code, title, kind, reference] of DEFINITIONS) {
    await call('POST', `/api/v1/plans/${plan.id}/controls`, {
      code,
      title,
      description: `${title} (exercice ${year}).`,
      referentials: ['iso_27001'],
      reference,
      domain: 'Gouvernance',
      owner_name: '',
      method: '',
      expected_evidence: '',
      automated: false,
      automation_github_url: null,
      schedule: { kind, anchorDate: `${year}-01-31` },
      active_from: null,
      active_to: null,
    });
  }
  const occurrences = (
    await call('GET', `/api/v1/plans/${plan.id}/occurrences?page_size=100`)
  ).items.sort(
    (left, right) =>
      left.occurrence_date.localeCompare(right.occurrence_date) ||
      left.control.code.localeCompare(right.control.code),
  );
  for (const [index, occurrence] of occurrences.entries()) {
    const letter = pattern[index % pattern.length];
    await call('PUT', `/api/v1/plans/${plan.id}/occurrences/${occurrence.id}/status`, {
      fait: letter !== 'X',
      conformite: OUTCOME[letter] ?? 'non_applicable',
      completed_date: occurrence.occurrence_date,
      comment: '',
      evidence_ref: null,
    });
  }
}
await shot('tendances', '/trends', /Tendances/);
// Hover the 2027 group to show the tooltip.
await page.getByTestId('trend-chart').getByRole('button').nth(1).hover();
await page.waitForTimeout(300);
await page.screenshot({ path: `${outDir}/tendances.png` });

await browser.close();
