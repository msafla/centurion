import { useCallback, useEffect, useState } from 'react';
import { ApiClientError, api } from '../lib/api';
import { ROLE_LABELS, type Role, useAuth } from '../lib/auth-context';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';

type Token = {
  id: string;
  name: string;
  prefix: string;
  scope: 'read' | 'write' | 'admin';
  created_at: string;
  expires_at: string;
  last_used_at: string | null;
  revoked_at: string | null;
  user_name: string;
};

type User = {
  id: string;
  display_name: string;
  email: string | null;
  provider: 'ldap' | 'oidc';
  role: Role;
  disabled: boolean;
  last_login_at: string | null;
};

const SCOPES: { value: Token['scope']; label: string; needs: Role }[] = [
  { value: 'read', label: 'Lecture', needs: 'viewer' },
  { value: 'write', label: 'Écriture', needs: 'editor' },
  { value: 'admin', label: 'Administration', needs: 'admin' },
];

const day = (iso: string | null) => (iso ? iso.slice(0, 10) : '—');

function message(cause: unknown): string {
  return cause instanceof ApiClientError ? `${cause.code} — ${cause.message}` : String(cause);
}

/** API tokens for scripts, and (admins) the list of users who signed in. */
export function AccessSettings() {
  const auth = useAuth();
  const [tokens, setTokens] = useState<Token[]>([]);
  const [users, setUsers] = useState<User[]>([]);
  const [name, setName] = useState('');
  const [scope, setScope] = useState<Token['scope']>('read');
  const [days, setDays] = useState(90);
  const [created, setCreated] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const isAdmin = auth.can('admin');

  const load = useCallback(async () => {
    const list = await api.get<{ items: Token[] }>(
      '/api/v1/auth/tokens',
      isAdmin ? { all: '1' } : {},
    );
    setTokens(list.items);
    if (isAdmin) setUsers((await api.get<{ items: User[] }>('/api/v1/auth/users')).items);
  }, [isAdmin]);

  useEffect(() => {
    if (auth.mode === 'enabled') load().catch((cause: unknown) => setError(message(cause)));
  }, [auth.mode, load]);

  if (auth.mode === 'none') {
    return (
      <div className="space-y-2 panel p-4">
        <h2 className="text-lg font-medium">Accès API</h2>
        <p className="text-sm text-[var(--color-text-secondary)]">
          Mode local sans connexion : l'API répond sur 127.0.0.1 avec les en-têtes{' '}
          <code>Origin</code> et <code>X-Centurion-Request: 1</code>. Les jetons d'API et les rôles
          s'activent avec l'authentification (LDAP ou OIDC), voir <code>docs/AUTH.md</code>.
        </p>
      </div>
    );
  }

  async function createToken() {
    setError(null);
    try {
      const result = await api.post<{ token: string }>('/api/v1/auth/tokens', {
        name,
        scope,
        expires_in_days: days,
      });
      setCreated(result.token);
      setName('');
      await load();
    } catch (cause) {
      setError(message(cause));
    }
  }

  async function revoke(id: string) {
    setError(null);
    try {
      await api.delete(`/api/v1/auth/tokens/${id}`);
      await load();
    } catch (cause) {
      setError(message(cause));
    }
  }

  async function toggleUser(user: User) {
    setError(null);
    try {
      await api.patch(`/api/v1/auth/users/${user.id}`, { disabled: !user.disabled });
      await load();
    } catch (cause) {
      setError(message(cause));
    }
  }

  return (
    <div className="space-y-4 panel p-4">
      <h2 className="text-lg font-medium">Jetons d'API</h2>
      <p className="text-sm text-[var(--color-text-secondary)]">
        Pour les scripts : <code>Authorization: Bearer &lt;jeton&gt;</code> sur <code>/api/v1</code>
        . Le jeton n'agit jamais au-delà de votre rôle ni de sa portée. Il n'est affiché qu'une
        fois.
      </p>
      {error ? (
        <p className="text-sm text-red-700" role="alert">
          {error}
        </p>
      ) : null}
      <div className="flex flex-wrap items-end gap-2">
        <div className="min-w-48 flex-1">
          <Label htmlFor="token-name">Nom du jeton</Label>
          <Input id="token-name" value={name} onChange={(event) => setName(event.target.value)} />
        </div>
        <div>
          <Label htmlFor="token-scope">Portée</Label>
          <select
            id="token-scope"
            className="block h-9 rounded-md border border-[var(--color-border-brand)] bg-white px-2 text-sm"
            value={scope}
            onChange={(event) => setScope(event.target.value as Token['scope'])}
          >
            {SCOPES.filter((entry) => auth.can(entry.needs)).map((entry) => (
              <option key={entry.value} value={entry.value}>
                {entry.label}
              </option>
            ))}
          </select>
        </div>
        <div>
          <Label htmlFor="token-days">Validité (jours)</Label>
          <Input
            id="token-days"
            type="number"
            min={1}
            max={365}
            className="w-24"
            value={days}
            onChange={(event) => setDays(Number(event.target.value))}
          />
        </div>
        <Button disabled={name.trim() === ''} onClick={() => void createToken()}>
          Créer le jeton
        </Button>
      </div>
      {created ? (
        <div className="space-y-1 rounded-md border border-amber-300 bg-amber-50 p-3 text-sm">
          <p className="font-medium">Copiez ce jeton maintenant, il ne sera plus affiché :</p>
          <code className="block break-all" data-testid="new-token">
            {created}
          </code>
          <div className="flex gap-2">
            <Button variant="outline" onClick={() => void navigator.clipboard?.writeText(created)}>
              Copier
            </Button>
            <Button variant="outline" onClick={() => setCreated(null)}>
              J'ai copié le jeton
            </Button>
          </div>
        </div>
      ) : null}
      <table className="w-full text-sm">
        <thead>
          <tr className="text-left text-[var(--color-text-secondary)]">
            <th className="py-1">Nom</th>
            {isAdmin ? <th>Propriétaire</th> : null}
            <th>Préfixe</th>
            <th>Portée</th>
            <th>Expire</th>
            <th>Dernier usage</th>
            <th />
          </tr>
        </thead>
        <tbody>
          {tokens.map((token) => (
            <tr key={token.id} className="border-t">
              <td className="py-1">{token.name}</td>
              {isAdmin ? <td>{token.user_name}</td> : null}
              <td>
                <code>{token.prefix}…</code>
              </td>
              <td>{SCOPES.find((entry) => entry.value === token.scope)?.label}</td>
              <td>{day(token.expires_at)}</td>
              <td>{day(token.last_used_at)}</td>
              <td className="text-right">
                {token.revoked_at ? (
                  <span className="text-[var(--color-text-secondary)]">Révoqué</span>
                ) : (
                  <Button variant="outline" onClick={() => void revoke(token.id)}>
                    Révoquer
                  </Button>
                )}
              </td>
            </tr>
          ))}
          {tokens.length === 0 ? (
            <tr>
              <td colSpan={7} className="py-2 text-[var(--color-text-secondary)]">
                Aucun jeton.
              </td>
            </tr>
          ) : null}
        </tbody>
      </table>

      {isAdmin ? (
        <>
          <h2 className="pt-2 text-lg font-medium">Utilisateurs</h2>
          <p className="text-sm text-[var(--color-text-secondary)]">
            Le rôle vient de l'annuaire ou de la liste OIDC à chaque connexion. Désactiver un compte
            ferme ses sessions et bloque ses jetons.
          </p>
          <table className="w-full text-sm">
            <thead>
              <tr className="text-left text-[var(--color-text-secondary)]">
                <th className="py-1">Nom</th>
                <th>E-mail</th>
                <th>Source</th>
                <th>Rôle</th>
                <th>Dernière connexion</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {users.map((user) => (
                <tr key={user.id} className="border-t">
                  <td className="py-1">{user.display_name}</td>
                  <td>{user.email ?? '—'}</td>
                  <td>{user.provider === 'ldap' ? 'LDAP' : 'OIDC'}</td>
                  <td>{ROLE_LABELS[user.role]}</td>
                  <td>{day(user.last_login_at)}</td>
                  <td className="text-right">
                    {user.id === auth.user?.id ? null : (
                      <Button variant="outline" onClick={() => void toggleUser(user)}>
                        {user.disabled ? 'Réactiver' : 'Désactiver'}
                      </Button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </>
      ) : null}
    </div>
  );
}
