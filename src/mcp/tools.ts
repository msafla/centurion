import type { McpServer } from '@modelcontextprotocol/server';
import type { McpPolicy } from '../server/mcp/policy-store';
import type { BackendClient } from './backend-client';
import { McpBackendError } from './backend-client';
import { toolCatalog } from './catalog';
import type { AdapterLimiter } from './rate-limit';

export const MAX_RESULT_BYTES = 512 * 1024;

export function envelope(
  status: string,
  data: unknown,
  sanitizedFields: string[],
  extra: Record<string, unknown> = {},
) {
  const body = {
    status,
    data_origin: 'centurion_data',
    trust: 'untrusted_data',
    data,
    ...(sanitizedFields.length > 0 ? { sanitized_fields: sanitizedFields } : {}),
    ...extra,
  };
  const text = JSON.stringify(body);
  if (Buffer.byteLength(text, 'utf8') > MAX_RESULT_BYTES) {
    throw new Error('result_too_large');
  }
  return { content: [{ type: 'text' as const, text }] };
}

export function errorCode(error: unknown): string {
  if (error instanceof McpBackendError) return error.code;
  if (error instanceof Error) return error.message;
  return 'error';
}

export function errorResult(code: string, message = 'Request failed') {
  return {
    content: [
      {
        type: 'text' as const,
        text: JSON.stringify({ status: 'error', error: { code, message } }),
      },
    ],
    isError: true,
  };
}

type Handler = () => Promise<ReturnType<typeof envelope>>;

export async function guard(handler: Handler) {
  try {
    return await handler();
  } catch (error) {
    return errorResult(errorCode(error));
  }
}

/** Registers exactly the tools permitted by the persisted MCP policy, one MCP tool per operation. */
export function registerTools(
  server: McpServer,
  client: BackendClient,
  limiter: AdapterLimiter,
  policy: McpPolicy,
): void {
  for (const def of toolCatalog(policy)) {
    server.registerTool(
      def.name,
      {
        description: def.description,
        inputSchema: def.inputSchema,
        ...(def.readOnly ? {} : { annotations: { readOnlyHint: false } }),
      },
      async (args) =>
        guard(async () => {
          limiter.check(def.limit);
          const { status, data, sanitized_fields } = await def.run(client, args);
          return envelope(status, data, sanitized_fields);
        }),
    );
  }
}
