import type { FastifyInstance } from 'fastify';

export const API_VERSION = 'v1';
const VERSIONED_PREFIX = `/api/${API_VERSION}/`;

/** `/api/v1/plans?x=1` -> `/api/plans?x=1`; any other URL is left unchanged. */
export function rewriteVersionedUrl(url: string): string {
  if (url === `/api/${API_VERSION}` || url.startsWith(`/api/${API_VERSION}?`)) {
    return `/api/meta${url.slice(`/api/${API_VERSION}`.length)}`;
  }
  if (url.startsWith(VERSIONED_PREFIX)) return `/api/${url.slice(VERSIONED_PREFIX.length)}`;
  return url;
}

function isUnversionedApi(originalUrl: string): boolean {
  return originalUrl.startsWith('/api/') && !originalUrl.startsWith(VERSIONED_PREFIX);
}

/**
 * Marks every response with the API version, and flags calls to the
 * unversioned `/api/...` alias as deprecated (RFC 9745 `Deprecation`, RFC 8288
 * `Link` to the successor version).
 */
export function registerApiVersioning(app: FastifyInstance): void {
  app.addHook('onSend', async (request, reply, payload) => {
    const original = request.originalUrl ?? request.url;
    if (!original.startsWith('/api')) return payload;
    reply.header('API-Version', API_VERSION);
    if (isUnversionedApi(original)) {
      const path = original.slice('/api/'.length);
      reply.header('Deprecation', 'true');
      reply.header('Link', `</api/${API_VERSION}/${path}>; rel="successor-version"`);
    }
    return payload;
  });
}
