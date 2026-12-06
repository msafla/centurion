import { LogOut } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { BrowserRouter, NavLink, Route, Routes } from 'react-router-dom';
import type { Page, PlanDto } from '../shared/schemas';
import { BrandMark } from './components/BrandMark';
import { api } from './lib/api';
import {
  AuthContext,
  type AuthState,
  type AuthUser,
  canFor,
  ROLE_LABELS,
  type Role,
  useAuth,
} from './lib/auth-context';
import { PlanContext, type PlanState } from './lib/plan-context';
import { AnnualPlan } from './pages/AnnualPlan';
import { ArchivedControls } from './pages/ArchivedControls';
import { ControlDetail } from './pages/ControlDetail';
import { Trends } from './pages/Trends';
import { Import } from './pages/Import';
import { Login, type Provider } from './pages/Login';
import { References } from './pages/References';
import { Reporting } from './pages/Reporting';
import { Search } from './pages/Search';
import { Settings } from './pages/Settings';
import { Summary } from './pages/Summary';

const NAV = [
  { to: '/', label: 'Synthèse' },
  { to: '/search', label: 'Recherche' },
  { to: '/plan', label: 'Plan annuel' },
  { to: '/trends', label: 'Tendances' },
  { to: '/references', label: 'Référentiels' },
  { to: '/archived', label: 'Archivés' },
  { to: '/reporting', label: 'Reporting' },
  { to: '/import', label: 'Import' },
  { to: '/settings', label: 'Paramètres' },
];

function initials(name: string): string {
  const parts = name.split(/[\s@.]+/).filter(Boolean);
  return ((parts[0]?.[0] ?? '?') + (parts[1]?.[0] ?? '')).toUpperCase();
}

type Session = {
  mode: 'none' | 'enabled';
  user: AuthUser | null;
  role: Role | null;
  providers: Provider[];
};

export function App() {
  const [session, setSession] = useState<Session | null>(null);
  const [bootError, setBootError] = useState<string | null>(null);

  const loadSession = useCallback(async () => {
    try {
      const [me, config] = await Promise.all([
        api.get<{ mode: Session['mode']; user: AuthUser | null; role: Role | null }>(
          '/api/v1/auth/me',
        ),
        api.get<{ providers: Provider[] }>('/api/v1/auth/config'),
      ]);
      setSession({ mode: me.mode, user: me.user, role: me.role, providers: config.providers });
    } catch (cause) {
      setBootError(String(cause));
    }
  }, []);

  useEffect(() => {
    void loadSession();
    const onLost = () => void loadSession();
    window.addEventListener('centurion:unauthenticated', onLost);
    return () => window.removeEventListener('centurion:unauthenticated', onLost);
  }, [loadSession]);

  if (bootError) {
    return (
      <p className="p-6 text-sm text-red-700" role="alert">
        {bootError}
      </p>
    );
  }
  if (!session) return null;
  if (session.mode === 'enabled' && !session.user) {
    return <Login providers={session.providers} onSignedIn={() => void loadSession()} />;
  }

  const auth: AuthState = {
    mode: session.mode,
    user: session.user,
    role: session.role,
    can: (role) => canFor(session.role, role),
    logout: async () => {
      await api.post('/api/v1/auth/logout');
      await loadSession();
    },
  };
  return (
    <AuthContext.Provider value={auth}>
      <Workspace />
    </AuthContext.Provider>
  );
}

function Workspace() {
  const auth = useAuth();
  const [plans, setPlans] = useState<PlanDto[]>([]);
  const [referentials, setReferentials] = useState<{ slug: string; label: string }[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(() =>
    localStorage.getItem('centurion.plan'),
  );
  const [error, setError] = useState<string | null>(null);

  const reloadPlans = useCallback(async () => {
    const [page, catalog] = await Promise.all([
      api.get<Page<PlanDto>>('/api/v1/plans', { page_size: 100 }),
      api.get<{ slug: string; label: string }[]>('/api/v1/referentials'),
    ]);
    setPlans(page.items);
    setReferentials(catalog);
    setSelectedId((current) => {
      if (current && page.items.some((plan) => plan.id === current)) return current;
      const currentYear = new Date().getFullYear();
      const preferred = page.items.find((plan) => plan.year === currentYear) ?? page.items[0];
      return preferred?.id ?? null;
    });
  }, []);

  useEffect(() => {
    reloadPlans().catch((cause: unknown) => setError(String(cause)));
  }, [reloadPlans]);

  useEffect(() => {
    if (selectedId) localStorage.setItem('centurion.plan', selectedId);
  }, [selectedId]);

  const plan = plans.find((entry) => entry.id === selectedId) ?? null;
  const labelBySlug = new Map(referentials.map((entry) => [entry.slug, entry.label]));
  const labelOf = (slug: string): string => labelBySlug.get(slug) ?? slug;
  const value: PlanState = {
    plans,
    plan,
    referentials,
    labelOf,
    reloadPlans,
    selectPlan: setSelectedId,
  };

  return (
    <PlanContext.Provider value={value}>
      <BrowserRouter>
        <div className="app-backdrop min-h-full text-[var(--color-ink)]">
          <a href="#contenu" className="skip-link">
            Aller au contenu
          </a>
          <header className="glass sticky top-0 z-40 border-b">
            <div className="mx-auto flex max-w-7xl flex-wrap items-center gap-x-4 gap-y-2 px-6 py-3 lg:flex-nowrap">
              <div className="flex shrink-0 items-center gap-2.5 text-[var(--color-brand-primary)]">
                <BrandMark className="h-7.5 w-7.5" />
                <span className="text-lg font-semibold tracking-tight">CENTURION</span>
              </div>
              <nav
                aria-label="Navigation principale"
                className="-mx-1 flex min-w-0 gap-0.5 overflow-x-auto px-1 py-1 text-sm max-lg:order-last max-lg:w-full"
              >
                {NAV.map((item) => (
                  <NavLink
                    key={item.to}
                    to={item.to}
                    end={item.to === '/'}
                    className={({ isActive }) =>
                      `shrink-0 whitespace-nowrap rounded-full px-2 py-1.5 2xl:px-2.5 transition-colors outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-brand-primary)] focus-visible:ring-offset-2 ${
                        isActive
                          ? 'bg-[var(--color-brand-primary)] text-white'
                          : 'text-[var(--color-text-secondary)] hover:bg-[rgb(69_29_199/0.08)] hover:text-[var(--color-brand-primary)]'
                      }`
                    }
                  >
                    {item.label}
                  </NavLink>
                ))}
              </nav>
              <label className="ml-auto flex shrink-0 items-center gap-2 text-sm text-[var(--color-text-secondary)]">
                <span className="sr-only">Plan</span>
                <select
                  aria-label="Choix du plan"
                  className="max-w-36 min-[1400px]:max-w-44 rounded-full border border-[var(--color-border-brand)] bg-white/80 px-3 py-1.5 text-sm text-[var(--color-ink)]"
                  value={plan?.id ?? ''}
                  onChange={(event) => setSelectedId(event.target.value)}
                >
                  {plans.length === 0 ? <option value="">Aucun plan</option> : null}
                  {plans.map((entry) => (
                    <option key={entry.id} value={entry.id}>
                      {entry.name}
                    </option>
                  ))}
                </select>
              </label>
              {auth.user ? (
                <div className="flex shrink-0 items-center gap-1 text-sm">
                  <span
                    className="flex items-center gap-2"
                    title={`${auth.user.display_name} · ${auth.role ? ROLE_LABELS[auth.role] : ''}`}
                  >
                    <span
                      aria-hidden="true"
                      className="grid h-7 w-7 place-items-center rounded-full bg-[var(--color-brand-primary)] text-xs font-semibold text-white"
                    >
                      {initials(auth.user.display_name)}
                    </span>
                    <span className="sr-only 2xl:not-sr-only 2xl:text-[var(--color-text-secondary)]">
                      {auth.user.display_name} ·{' '}
                      <span className="font-medium text-[var(--color-ink)]">
                        {auth.role ? ROLE_LABELS[auth.role] : ''}
                      </span>
                    </span>
                  </span>
                  <button
                    type="button"
                    aria-label="Se déconnecter"
                    title="Se déconnecter"
                    className="grid h-8 w-8 place-items-center rounded-full text-[var(--color-brand-primary)] outline-none hover:bg-[rgb(69_29_199/0.08)] focus-visible:ring-2 focus-visible:ring-[var(--color-brand-primary)]"
                    onClick={() => void auth.logout()}
                  >
                    <LogOut className="h-4 w-4" aria-hidden="true" />
                  </button>
                </div>
              ) : null}
            </div>
          </header>

          {error ? (
            <p className="mx-auto max-w-7xl px-6 py-3 text-sm text-red-700" role="alert">
              {error}
            </p>
          ) : null}

          <main id="contenu" tabIndex={-1} className="mx-auto max-w-7xl px-6 py-8 outline-none">
            {auth.mode === 'enabled' && !auth.can('editor') ? (
              <p className="mb-6 rounded-md border border-[var(--color-border-brand)] bg-white/70 px-3 py-2 text-sm text-[var(--color-text-secondary)]">
                Accès en lecture seule : les modifications seront refusées.
              </p>
            ) : null}
            <Routes>
              <Route path="/" element={<Summary />} />
              <Route path="/search" element={<Search />} />
              <Route path="/plan" element={<AnnualPlan />} />
              <Route path="/trends" element={<Trends />} />
              <Route path="/control/:controlId" element={<ControlDetail />} />
              <Route path="/references" element={<References />} />
              <Route path="/archived" element={<ArchivedControls />} />
              <Route path="/reporting" element={<Reporting />} />
              <Route path="/import" element={<Import />} />
              <Route path="/settings" element={<Settings />} />
            </Routes>
          </main>
        </div>
      </BrowserRouter>
    </PlanContext.Provider>
  );
}
