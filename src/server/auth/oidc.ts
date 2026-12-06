import * as client from 'openid-client';
import { type OidcConfig, type Role, ROLES, roleRank } from './config';
import { type DirectoryUser, LoginRejected } from './ldap';

/** Role for a verified e-mail: explicit lists first, then the domain default. */
export function roleForEmail(email: string, config: OidcConfig): Role | null {
  const address = email.toLowerCase();
  let best: Role | null = null;
  for (const role of ROLES) {
    if (
      config.roleEmails[role].includes(address) &&
      (best === null || roleRank(role) > roleRank(best))
    ) {
      best = role;
    }
  }
  if (best) return best;
  const domain = address.split('@')[1] ?? '';
  if (config.defaultRole && config.allowedDomains.includes(domain)) return config.defaultRole;
  return null;
}

type Pending = { verifier: string; state: string; nonce: string; expiresAt: number };

const TRANSACTION_TTL_MS = 10 * 60_000;
const MAX_PENDING = 1000;

/**
 * Authorization-code flow with PKCE, state and nonce. Pending transactions are
 * held in memory (single process) and keyed by a random id kept in a short
 * HttpOnly cookie, so nothing sensitive travels through the browser.
 */
export class OidcProvider {
  private configuration: client.Configuration | null = null;
  private readonly pending = new Map<string, Pending>();

  constructor(
    readonly config: OidcConfig,
    readonly redirectUri: string,
  ) {}

  private async discover(): Promise<client.Configuration> {
    if (this.configuration) return this.configuration;
    this.configuration = await client.discovery(
      new URL(this.config.issuer),
      this.config.clientId,
      this.config.clientSecret,
      undefined,
      this.config.allowInsecureIssuer ? { execute: [client.allowInsecureRequests] } : undefined,
    );
    return this.configuration;
  }

  private prune(now: number): void {
    for (const [id, entry] of this.pending) if (entry.expiresAt <= now) this.pending.delete(id);
    while (this.pending.size >= MAX_PENDING) {
      const oldest = this.pending.keys().next().value;
      if (oldest === undefined) break;
      this.pending.delete(oldest);
    }
  }

  /** Returns the provider URL to redirect to and the transaction id for the cookie. */
  async start(now: number): Promise<{ url: string; transactionId: string }> {
    const configuration = await this.discover();
    this.prune(now);
    const verifier = client.randomPKCECodeVerifier();
    const state = client.randomState();
    const nonce = client.randomNonce();
    const transactionId = client.randomState();
    this.pending.set(transactionId, {
      verifier,
      state,
      nonce,
      expiresAt: now + TRANSACTION_TTL_MS,
    });
    const url = client.buildAuthorizationUrl(configuration, {
      redirect_uri: this.redirectUri,
      scope: 'openid email profile',
      code_challenge: await client.calculatePKCECodeChallenge(verifier),
      code_challenge_method: 'S256',
      state,
      nonce,
      prompt: 'select_account',
    });
    return { url: url.href, transactionId };
  }

  /** Completes the flow from the callback URL; the transaction is single-use. */
  async finish(
    transactionId: string | undefined,
    callbackUrl: URL,
    now: number,
  ): Promise<DirectoryUser> {
    const entry = transactionId ? this.pending.get(transactionId) : undefined;
    if (transactionId) this.pending.delete(transactionId);
    if (!entry || entry.expiresAt <= now) {
      throw new LoginRejected('invalid_credentials', 'Login transaction expired or unknown');
    }
    const configuration = await this.discover();
    let claims: client.IDToken | undefined;
    try {
      const tokens = await client.authorizationCodeGrant(configuration, callbackUrl, {
        pkceCodeVerifier: entry.verifier,
        expectedState: entry.state,
        expectedNonce: entry.nonce,
        idTokenExpected: true,
      });
      claims = tokens.claims();
    } catch (cause) {
      throw new LoginRejected('invalid_credentials', `OIDC exchange failed: ${String(cause)}`);
    }
    if (!claims) throw new LoginRejected('invalid_credentials', 'No ID token');
    const email = typeof claims.email === 'string' ? claims.email.toLowerCase() : null;
    if (!email || claims.email_verified !== true) {
      throw new LoginRejected('no_role', 'The provider did not return a verified e-mail');
    }
    const role = roleForEmail(email, this.config);
    if (!role) throw new LoginRejected('no_role', 'No CENTURION role for this account');
    const name = typeof claims.name === 'string' && claims.name ? claims.name : email;
    return {
      subject: `oidc:${this.config.issuer}#${claims.sub}`,
      display_name: name,
      email,
      role,
    };
  }
}
