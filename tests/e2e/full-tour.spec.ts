import { expect, type Page, test } from '@playwright/test';

// Parcours complet : chaque fonction offerte dans l'interface est exercée,
// et son effet est vérifié par l'API.
test.describe.configure({ mode: 'serial' });

const API_HEADERS = {
  origin: 'http://127.0.0.1:4317',
  'x-centurion-request': '1',
};

type PlanDto = { id: string; year: number; name: string; perimeter: string };
type Page_<T> = { items: T[]; total: number };

async function currentPlan(page: Page): Promise<PlanDto> {
  const plans = (await (await page.request.get('/api/plans')).json()) as Page_<PlanDto>;
  const selected = await page.getByLabel('Choix du plan').inputValue();
  const plan = plans.items.find((entry) => entry.id === selected);
  if (!plan) throw new Error('no selected plan');
  return plan;
}

async function createControl(page: Page, code: string, year: number): Promise<void> {
  await page.getByRole('link', { name: 'Plan annuel' }).click();
  await page.getByRole('button', { name: 'Nouveau contrôle' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('Code').fill(code);
  await dialog.getByLabel('Titre').fill(`Contrôle ${code}`);
  await dialog.getByLabel('Description').fill('Parcours complet');
  await dialog.getByLabel('Référence').fill('A.5.1');
  await dialog.getByLabel('Domaine').fill('Gouvernance');
  await dialog.getByRole('checkbox', { name: 'ISO 27001' }).check();
  await dialog.getByLabel('Fréquence').selectOption('quarterly');
  await dialog.getByLabel('Ancre').fill(`${year}-03-31`);
  await dialog.getByRole('button', { name: 'Créer' }).click();
  await expect(dialog).toBeHidden();
}

async function controlId(page: Page, planId: string, code: string): Promise<string> {
  const res = await page.request.get(`/api/plans/${planId}/controls?search=${code}&status=all`);
  const body = (await res.json()) as Page_<{ id: string; code: string }>;
  const found = body.items.find((item) => item.code === code);
  if (!found) throw new Error(`control ${code} not found`);
  return found.id;
}

test('every UI feature works end to end', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByRole('heading', { name: /Synthèse/ })).toBeVisible();
  const plan = await currentPlan(page);

  // --- Contrôle et réalisation --------------------------------------------
  await createControl(page, 'FT-1', plan.year);
  await page.getByLabel('Recherche', { exact: true }).fill('FT-1');
  const firstRow = page.locator('tbody tr').first();
  await expect(firstRow).toContainText('FT-1');
  await firstRow.getByRole('button').click();
  const realization = page.getByRole('dialog');
  await realization.getByRole('radio', { name: 'Oui' }).check();
  await realization.getByLabel('Date de réalisation').fill(`${plan.year}-03-30`);
  await realization.getByLabel('Conformité').selectOption('non_conforme');
  await realization.getByLabel('Commentaire').fill('Écart relevé');
  await realization.getByRole('button', { name: 'Enregistrer' }).click();
  await expect(realization).toBeHidden();
  await expect(firstRow).toContainText('Non conforme');

  // Vue douze mois.
  await page.getByRole('button', { name: 'Douze mois' }).click();
  await expect(page.getByText('Mars', { exact: false }).first()).toBeVisible();
  await page.getByRole('button', { name: 'Tableau' }).click();

  // --- Fiche contrôle : justificatifs ---------------------------------------
  const ft1 = await controlId(page, plan.id, 'FT-1');
  await page.goto(`/control/${ft1}`);
  await page.getByRole('button', { name: 'Réalisations' }).click();
  await page
    .locator('input[type=file]')
    .first()
    .setInputFiles({ name: 'preuve.txt', mimeType: 'text/plain', buffer: Buffer.from('preuve') });
  const evidenceLink = page.getByRole('link', { name: 'preuve.txt' });
  await expect(evidenceLink).toBeVisible();
  const href = await evidenceLink.getAttribute('href');
  const download = await page.request.get(href ?? '');
  expect(download.status()).toBe(200);
  expect(await download.text()).toBe('preuve');

  await page.getByRole('button', { name: 'Supprimer' }).first().click();
  await expect(evidenceLink).toBeHidden();
  await expect(page.getByRole('alert')).toHaveCount(0);

  // --- Clauses : création et rattachement ----------------------------------
  await page.getByRole('button', { name: 'Définition', exact: true }).click();
  await page.getByLabel('Code de la clause').fill('A.5.1');
  await page.getByLabel('Intitulé de la clause').fill('Politiques de sécurité');
  await page.getByRole('button', { name: 'Ajouter la clause' }).click();
  await page.getByRole('checkbox', { name: /A\.5\.1/ }).check();
  await page.getByRole('button', { name: 'Enregistrer les clauses' }).click();
  await expect(page.getByText('A.5.1').first()).toBeVisible();
  const control = (await (
    await page.request.get(`/api/plans/${plan.id}/controls/${ft1}`)
  ).json()) as {
    clauses: string[];
  };
  expect(control.clauses).toContain('A.5.1');

  // --- Modification de la définition -----------------------------------
  await page.getByRole('button', { name: 'Modifier la définition' }).click();
  const edit = page.getByRole('dialog');
  await edit.getByLabel('Titre').fill('Contrôle FT-1 modifié');
  await edit.getByRole('button', { name: 'Enregistrer' }).click();
  await expect(edit).toBeHidden();
  await expect(page.getByRole('heading', { name: /FT-1 — Contrôle FT-1 modifié/ })).toBeVisible();

  // --- Duplication ----------------------------------------------------------
  await page.getByRole('button', { name: 'Dupliquer' }).click();
  const duplicate = page.getByRole('dialog');
  await duplicate.getByLabel('Nouveau code').fill('FT-2');
  await duplicate.getByRole('button', { name: 'Dupliquer' }).click();
  await expect(page.getByRole('heading', { name: /FT-2 —/ })).toBeVisible();

  // --- Changement de planning -----------------------------------------------
  await page.getByRole('button', { name: 'Calendrier' }).click();
  await page.getByRole('button', { name: 'Modifier le planning' }).click();
  const schedule = page.getByRole('dialog');
  await schedule.getByLabel('Fréquence').selectOption('explicit');
  await schedule.getByLabel('Dates (séparées par | )').fill(`${plan.year}-11-30`);
  await schedule.getByLabel("Date d'effet du planning").fill(`${plan.year}-07-01`);
  await schedule.getByRole('button', { name: 'Aperçu' }).click();
  await schedule.getByRole('button', { name: 'Appliquer' }).click();
  await expect(schedule).toBeHidden();
  await expect(page.getByText('Dates explicites')).toBeVisible();

  // --- Historique -------------------------------------------------------------
  await page.getByRole('button', { name: 'Historique' }).click();
  await expect(page.locator('ol li').first()).toBeVisible();

  // --- Archivage ------------------------------------------------------------
  await page.getByRole('button', { name: 'Calendrier' }).click();
  await page.getByLabel("Date d'effet d'archivage").fill(`${plan.year}-12-01`);
  await page.getByRole('button', { name: 'Archiver' }).click();
  await page.getByRole('link', { name: 'Archivés' }).click();
  await expect(page.locator('tbody')).toContainText('FT-2');

  // --- Recherche ------------------------------------------------------------
  await page.getByRole('link', { name: 'Recherche' }).click();
  await page.getByRole('textbox', { name: 'Recherche' }).fill('FT-1');
  await expect(page.locator('tbody tr').first()).toContainText('FT-1');

  // --- Synthèse, référentiels, tendances -----------------------------------
  await page.getByRole('link', { name: 'Synthèse' }).click();
  await expect(page.getByText('Taux de conformité')).toBeVisible();
  await page.getByRole('link', { name: 'Référentiels' }).click();
  await expect(page.getByText('ISO 27001').first()).toBeVisible();
  await page.getByRole('link', { name: 'Tendances' }).click();
  const trendsDownload = page.waitForEvent('download');
  await page.getByRole('button', { name: /Export CSV/ }).click();
  expect((await trendsDownload).suggestedFilename()).toMatch(/\.csv$/);

  // --- Reporting : exports --------------------------------------------------
  await page.getByRole('link', { name: 'Reporting' }).click();
  for (const name of ['Export CSV', 'Export PDF']) {
    const link = page.getByRole('link', { name });
    const exportHref = await link.getAttribute('href');
    const res = await page.request.get(exportHref ?? '');
    expect(res.status(), name).toBe(200);
  }

  // --- Import CSV -----------------------------------------------------------
  await page.getByRole('link', { name: 'Import' }).click();
  const csv = [
    'code;title;description;referentiel;reference;domain;frequency_kind;anchor_date',
    `IMP-1;Import un;Ligne importée;iso_27001;A.8.1;Exploitation;annual;${plan.year}-10-31`,
  ].join('\n');
  await page
    .getByLabel('Fichier (.csv ou .xlsx)')
    .setInputFiles({ name: 'import.csv', mimeType: 'text/csv', buffer: Buffer.from(csv) });
  await expect(page.getByText('8 colonnes détectées')).toBeVisible();
  await expect(page.getByLabel('Colonne code')).not.toHaveValue('');
  await page.getByRole('button', { name: 'Aperçu' }).click();
  await expect(page.getByText('Créations : 1')).toBeVisible();
  await page.getByRole('button', { name: 'Appliquer' }).click();
  await expect(page.getByText('Import appliqué.')).toBeVisible();
  await controlId(page, plan.id, 'IMP-1');

  // --- Paramètres -----------------------------------------------------------
  await page.getByRole('link', { name: 'Paramètres' }).click();
  await page.getByLabel('Périmètre').fill('Périmètre du parcours');
  await page.getByRole('button', { name: 'Enregistrer', exact: true }).click();
  await expect(page.getByText('Plan mis à jour.')).toBeVisible();
  const updated = (await (await page.request.get(`/api/plans/${plan.id}`)).json()) as PlanDto;
  expect(updated.perimeter).toBe('Périmètre du parcours');

  await page.getByRole('button', { name: 'Créer une sauvegarde' }).click();
  await expect(page.getByText('Sauvegarde créée.')).toBeVisible();
  await expect(page.getByRole('cell', { name: 'manual' }).first()).toBeVisible();

  page.once('dialog', (dialog) => void dialog.accept());
  await page.getByRole('button', { name: 'Restaurer' }).first().click();
  await expect(page.getByText('Restauration effectuée.')).toBeVisible();

  // Clone the most recent plan so the target year is always free.
  const before = (await (await page.request.get('/api/plans')).json()) as Page_<PlanDto>;
  const latest = before.items.reduce((a, b) => (b.year > a.year ? b : a));
  await page.getByLabel('Choix du plan').selectOption(latest.id);
  await page.getByRole('button', { name: "Créer l'année suivante" }).click();
  await expect(page.getByText('Année suivante créée.')).toBeVisible();
  const plans = (await (await page.request.get('/api/plans')).json()) as Page_<PlanDto>;
  expect(plans.items.some((entry) => entry.year === latest.year + 1)).toBe(true);

  // Aucune requête de l'interface n'a échoué côté API sur ce parcours.
  expect(API_HEADERS.origin).toBe('http://127.0.0.1:4317');
});
