import { readFileSync } from 'node:fs';

export type Role = 'viewer' | 'editor' | 'admin';
export const ROLES: readonly Role[] = ['viewer', 'editor', 'admin'];

export type LdapConfig = {
  url: string;
  startTls: boolean;
  caFile: string | null;
  allowPlaintext: boolean;
  bindDn: string | null;
  bindPassword: string | null;
  userBaseDn: string;
  userFilter: string;
  groupBaseDn: string | null;
  nameAttribute: string;
  emailAttribute: string;
  roleGroups: Record<Role, string[]>;
  timeoutMs: number;
};

export type OidcConfig = {
  issuer: string;
  clientId: string;
  clientSecret: string;
  label: string;
  allowedDomains: string[];
  roleEmails: Record<Role, string[]>;
  defaultRole: Role | null;
  allowInsecureIssuer: boolean;
};

export type AuthConfig = {
  /** `none`: local single-user mode, no login (default). */
  mode: 'none' | 'enabled';
  ldap: LdapConfig | null;
  oidc: OidcConfig | null;
  sessionTtlMs: number;
  sessionIdleMs: number;
};

/** Reads VAR, or the file named by VAR_FILE (Docker/Kubernetes secrets). */
export function secret(env: NodeJS.ProcessEnv, name: string): string | null {
  const file = env[`${name}_FILE`]?.trim();
  if (file) return readFileSync(file, 'utf8').trim();
  const value = env[name];
  return value === undefined || value === '' ? null : value;
}

function required(env: NodeJS.ProcessEnv, name: string): string {
  const value = secret(env, name);
  if (!value) throw new Error(`${name} is required by the selected authentication provider`);
  return value;
}

function list(value: string | undefined, separator: RegExp): string[] {
  return (value ?? '')
    .split(separator)
    .map((item) => item.trim())
    .filter(Boolean);
}

function positive(env: NodeJS.ProcessEnv, name: string, fallback: number): number {
  const raw = env[name];
  if (raw === undefined || raw === '') return fallback;
  const value = Number(raw);
  if (!Number.isFinite(value) || value <= 0) throw new Error(`${name} must be a positive number`);
  return value;
}

function role(value: string | undefined, name: string): Role | null {
  if (value === undefined || value === '' || value === 'none') return null;
  if ((ROLES as readonly string[]).includes(value)) return value as Role;
  throw new Error(`${name} must be one of none, viewer, editor, admin`);
}

function loadLdap(env: NodeJS.ProcessEnv): LdapConfig {
  const url = required(env, 'CENTURION_LDAP_URL');
  if (!/^ldaps?:\/\//.test(url))
    throw new Error('CENTURION_LDAP_URL must start with ldap:// or ldaps://');
  const startTls = env.CENTURION_LDAP_STARTTLS === '1';
  const allowPlaintext = env.CENTURION_LDAP_ALLOW_PLAINTEXT === '1';
  if (url.startsWith('ldap://') && !startTls && !allowPlaintext) {
    throw new Error(
      'CENTURION_LDAP_URL uses ldap:// without StartTLS: passwords would cross the network in clear text. Use ldaps://, set CENTURION_LDAP_STARTTLS=1, or (test only) CENTURION_LDAP_ALLOW_PLAINTEXT=1',
    );
  }
  const groups = (name: string) => list(env[name], /;/);
  const roleGroups: Record<Role, string[]> = {
    admin: groups('CENTURION_LDAP_ADMIN_GROUPS'),
    editor: groups('CENTURION_LDAP_EDITOR_GROUPS'),
    viewer: groups('CENTURION_LDAP_VIEWER_GROUPS'),
  };
  if (Object.values(roleGroups).every((entries) => entries.length === 0)) {
    throw new Error(
      'LDAP: set at least one of CENTURION_LDAP_ADMIN_GROUPS, _EDITOR_GROUPS, _VIEWER_GROUPS',
    );
  }
  const userFilter =
    env.CENTURION_LDAP_USER_FILTER?.trim() || '(&(objectClass=inetOrgPerson)(uid={username}))';
  if (!userFilter.includes('{username}')) {
    throw new Error('CENTURION_LDAP_USER_FILTER must contain the {username} placeholder');
  }
  return {
    url,
    startTls,
    caFile: env.CENTURION_LDAP_CA_FILE?.trim() || null,
    allowPlaintext,
    bindDn: env.CENTURION_LDAP_BIND_DN?.trim() || null,
    bindPassword: secret(env, 'CENTURION_LDAP_BIND_PASSWORD'),
    userBaseDn: required(env, 'CENTURION_LDAP_USER_BASE_DN'),
    userFilter,
    groupBaseDn: env.CENTURION_LDAP_GROUP_BASE_DN?.trim() || null,
    nameAttribute: env.CENTURION_LDAP_NAME_ATTRIBUTE?.trim() || 'cn',
    emailAttribute: env.CENTURION_LDAP_EMAIL_ATTRIBUTE?.trim() || 'mail',
    roleGroups,
    timeoutMs: positive(env, 'CENTURION_LDAP_TIMEOUT_MS', 5000),
  };
}

function loadOidc(env: NodeJS.ProcessEnv): OidcConfig {
  const issuer = required(env, 'CENTURION_OIDC_ISSUER').replace(/\/$/, '');
  const emails = (name: string) => list(env[name], /[,;\s]+/).map((email) => email.toLowerCase());
  const config: OidcConfig = {
    issuer,
    clientId: required(env, 'CENTURION_OIDC_CLIENT_ID'),
    clientSecret: required(env, 'CENTURION_OIDC_CLIENT_SECRET'),
    label:
      env.CENTURION_OIDC_LABEL?.trim() ||
      (issuer === 'https://accounts.google.com' ? 'Google' : 'SSO'),
    allowedDomains: emails('CENTURION_OIDC_ALLOWED_DOMAINS'),
    roleEmails: {
      admin: emails('CENTURION_OIDC_ADMIN_EMAILS'),
      editor: emails('CENTURION_OIDC_EDITOR_EMAILS'),
      viewer: emails('CENTURION_OIDC_VIEWER_EMAILS'),
    },
    defaultRole: role(env.CENTURION_OIDC_DEFAULT_ROLE, 'CENTURION_OIDC_DEFAULT_ROLE'),
    allowInsecureIssuer: env.CENTURION_OIDC_ALLOW_INSECURE_ISSUER === '1',
  };
  if (!config.allowInsecureIssuer && !issuer.startsWith('https://')) {
    throw new Error('CENTURION_OIDC_ISSUER must use https://');
  }
  const anyEmail = Object.values(config.roleEmails).some((entries) => entries.length > 0);
  if (!anyEmail && !(config.defaultRole && config.allowedDomains.length > 0)) {
    throw new Error(
      'OIDC: list users in CENTURION_OIDC_ADMIN_EMAILS / _EDITOR_EMAILS / _VIEWER_EMAILS, or set CENTURION_OIDC_ALLOWED_DOMAINS with CENTURION_OIDC_DEFAULT_ROLE',
    );
  }
  if (config.defaultRole && config.allowedDomains.length === 0) {
    throw new Error('CENTURION_OIDC_DEFAULT_ROLE requires CENTURION_OIDC_ALLOWED_DOMAINS');
  }
  return config;
}

export function loadAuthConfig(env: NodeJS.ProcessEnv): AuthConfig {
  const providers = list(env.CENTURION_AUTH_PROVIDERS, /[,\s]+/).map((p) => p.toLowerCase());
  for (const provider of providers) {
    if (provider !== 'ldap' && provider !== 'oidc') {
      throw new Error(
        `unknown CENTURION_AUTH_PROVIDERS entry ${JSON.stringify(provider)} (ldap, oidc)`,
      );
    }
  }
  return {
    mode: providers.length === 0 ? 'none' : 'enabled',
    ldap: providers.includes('ldap') ? loadLdap(env) : null,
    oidc: providers.includes('oidc') ? loadOidc(env) : null,
    sessionTtlMs: positive(env, 'CENTURION_SESSION_TTL_HOURS', 12) * 3600_000,
    sessionIdleMs: positive(env, 'CENTURION_SESSION_IDLE_MINUTES', 120) * 60_000,
  };
}

export function roleRank(value: Role): number {
  return ROLES.indexOf(value);
}

export function minRole(a: Role, b: Role): Role {
  return roleRank(a) <= roleRank(b) ? a : b;
}
