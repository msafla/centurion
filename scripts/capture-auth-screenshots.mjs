// Screenshots of the signed-in experience (login page, user menu, read-only
// banner, API tokens). A local mock OpenID provider stands in for Google.
//
// Start the server first, in demo mode with authentication, for example:
//   CENTURION_DEMO=1 CENTURION_DATA_DIR=$PWD/data/demo \
//   CENTURION_AUTH_PROVIDERS=ldap,oidc \
//   CENTURION_LDAP_URL=ldaps://ldap.example.org \
//   CENTURION_LDAP_USER_BASE_DN=ou=people,dc=example,dc=org \
//   CENTURION_LDAP_ADMIN_GROUPS=cn=centurion-admins,ou=groups,dc=example,dc=org \
//   CENTURION_OIDC_ISSUER=http://localhost:9400 CENTURION_OIDC_ALLOW_INSECURE_ISSUER=1 \
//   CENTURION_OIDC_LABEL=Google CENTURION_OIDC_CLIENT_ID=centurion CENTURION_OIDC_CLIENT_SECRET=x \
//   CENTURION_OIDC_ADMIN_EMAILS=camille.bernard@example.org \
//   CENTURION_OIDC_VIEWER_EMAILS=leo.martin@example.org \
//   node dist/server/index.js
// then: CAPTURE_DIR=docs/auth node scripts/capture-auth-screenshots.mjs
import { mkdirSync } from 'node:fs';
import { chromium } from '@playwright/test';
import { OAuth2Server } from 'oauth2-mock-server';

const outDir = process.env.CAPTURE_DIR ?? 'docs/auth';
const deviceScaleFactor = Number(process.env.SCALE ?? 1);
const base = 'http://127.0.0.1:4317';
mkdirSync(outDir, { recursive: true });

let person = { email: 'camille.bernard@example.org', name: 'Camille Bernard' };
const provider = new OAuth2Server();
await provider.issuer.keys.generate('RS256');
await provider.start(9400, '127.0.0.1');
provider.service.on('beforeTokenSigning', (token) => {
  token.payload.email = person.email;
  token.payload.email_verified = true;
  token.payload.name = person.name;
});

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, deviceScaleFactor });
const save = async (name) => {
  await page.waitForTimeout(400);
  await page.screenshot({ path: `${outDir}/${name}.png` });
  console.log('captured', name);
};

await page.goto(base);
await page.getByLabel('Identifiant').waitFor();
await save('connexion');

await page.getByRole('link', { name: 'Se connecter avec Google' }).click();
await page.getByTitle('Camille Bernard · Administrateur').waitFor();
await page.getByRole('heading', { name: /Synthèse/ }).waitFor();
await save('session-administrateur');

await page.getByRole('link', { name: 'Paramètres' }).click();
await page.getByLabel('Nom du jeton').fill('Pipeline CI');
await page.getByLabel('Portée').selectOption('write');
await page.getByRole('button', { name: 'Créer le jeton' }).click();
await page.getByTestId('new-token').waitFor();
await page.getByRole('heading', { name: "Jetons d'API" }).evaluate((el) =>
  window.scrollTo({ top: el.getBoundingClientRect().top + window.scrollY - 90, behavior: 'instant' }),
);
// Never publish a token, even a throwaway one: blur the secret and its prefix.
await page.evaluate(() => {
  for (const code of document.querySelectorAll('code')) {
    if (code.textContent?.startsWith('cent_')) code.style.filter = 'blur(6px)';
  }
});
await save('jetons-api');

await page.getByRole('button', { name: 'Se déconnecter' }).click();
person = { email: 'leo.martin@example.org', name: 'Léo Martin' };
await page.getByRole('link', { name: 'Se connecter avec Google' }).click();
await page.getByText('Accès en lecture seule').waitFor();
await page.getByRole('link', { name: 'Plan annuel' }).click();
await page.locator('tbody tr').first().waitFor();
await save('lecture-seule');

await browser.close();
await provider.stop();
