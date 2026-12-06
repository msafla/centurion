import { createContext, useContext } from 'react';

export type Role = 'viewer' | 'editor' | 'admin';

export type AuthUser = {
  id: string;
  display_name: string;
  email: string | null;
  provider: 'ldap' | 'oidc';
  role: Role;
};

export type AuthState = {
  mode: 'none' | 'enabled';
  user: AuthUser | null;
  role: Role | null;
  /** True when the current identity holds at least this role. */
  can: (role: Role) => boolean;
  logout: () => Promise<void>;
};

const RANK: Record<Role, number> = { viewer: 0, editor: 1, admin: 2 };

export function canFor(current: Role | null, needed: Role): boolean {
  return current !== null && RANK[current] >= RANK[needed];
}

export const ROLE_LABELS: Record<Role, string> = {
  viewer: 'Lecteur',
  editor: 'Éditeur',
  admin: 'Administrateur',
};

export const AuthContext = createContext<AuthState>({
  mode: 'none',
  user: null,
  role: 'admin',
  can: () => true,
  logout: async () => undefined,
});

export function useAuth(): AuthState {
  return useContext(AuthContext);
}
