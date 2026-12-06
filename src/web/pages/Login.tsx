import { type FormEvent, useState } from 'react';
import { BrandMark } from '../components/BrandMark';
import { ApiClientError, api } from '../lib/api';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';

export type Provider = {
  id: 'ldap' | 'oidc';
  label: string;
  kind: 'password' | 'redirect';
  start?: string;
};

const LOGIN_ERRORS: Record<string, string> = {
  no_role: "Ce compte n'a pas de rôle dans CENTURION. Demandez l'accès à un administrateur.",
  invalid_credentials: 'La connexion a échoué ou a expiré. Réessayez.',
  account_disabled: 'Ce compte est désactivé.',
  login_failed: 'La connexion a échoué. Réessayez.',
};

const API_ERRORS: Record<string, string> = {
  invalid_credentials: 'Identifiant ou mot de passe incorrect.',
  no_role: LOGIN_ERRORS.no_role ?? '',
  account_disabled: 'Ce compte est désactivé.',
  login_rate_limited: 'Trop de tentatives. Réessayez dans quelques minutes.',
  directory_unavailable: "L'annuaire est injoignable. Prévenez l'administrateur.",
};

export function Login({
  providers,
  onSignedIn,
}: {
  providers: Provider[];
  onSignedIn: () => void;
}) {
  const initial = new URLSearchParams(window.location.search).get('login_error');
  const [error, setError] = useState<string | null>(
    initial ? (LOGIN_ERRORS[initial] ?? LOGIN_ERRORS.login_failed ?? null) : null,
  );
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const ldap = providers.find((provider) => provider.kind === 'password');
  const redirects = providers.filter((provider) => provider.kind === 'redirect');

  async function submit(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await api.post('/api/v1/auth/ldap/login', { username, password });
      window.history.replaceState(null, '', window.location.pathname);
      onSignedIn();
    } catch (cause) {
      setPassword('');
      setError(
        cause instanceof ApiClientError ? (API_ERRORS[cause.code] ?? cause.message) : String(cause),
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="app-backdrop flex min-h-screen items-center justify-center p-6">
      <main id="contenu" className="glass w-full max-w-sm space-y-6 rounded-2xl border p-8">
        <div className="flex items-center gap-2.5 text-[var(--color-brand-primary)]">
          <BrandMark className="h-8 w-8" />
          <h1 className="text-xl font-semibold tracking-tight">CENTURION</h1>
        </div>
        <p className="text-sm text-[var(--color-text-secondary)]">
          Connectez-vous pour accéder au plan de contrôle.
        </p>
        {error ? (
          <p
            className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-800"
            role="alert"
          >
            {error}
          </p>
        ) : null}
        {ldap ? (
          <form className="space-y-3" onSubmit={(event) => void submit(event)}>
            <div>
              <Label htmlFor="login-username">Identifiant</Label>
              <Input
                id="login-username"
                autoComplete="username"
                required
                value={username}
                onChange={(event) => setUsername(event.target.value)}
              />
            </div>
            <div>
              <Label htmlFor="login-password">Mot de passe</Label>
              <Input
                id="login-password"
                type="password"
                autoComplete="current-password"
                required
                value={password}
                onChange={(event) => setPassword(event.target.value)}
              />
            </div>
            <Button type="submit" className="w-full" disabled={busy}>
              Se connecter
            </Button>
            <p className="text-xs text-[var(--color-text-secondary)]">{ldap.label}</p>
          </form>
        ) : null}
        {ldap && redirects.length > 0 ? (
          <div className="flex items-center gap-3 text-xs text-[var(--color-text-secondary)]">
            <span className="h-px flex-1 bg-[var(--color-border-brand)]" />
            ou
            <span className="h-px flex-1 bg-[var(--color-border-brand)]" />
          </div>
        ) : null}
        {redirects.map((provider) => (
          <Button key={provider.id} asChild variant="outline" className="w-full">
            <a href={provider.start}>Se connecter avec {provider.label}</a>
          </Button>
        ))}
      </main>
    </div>
  );
}
