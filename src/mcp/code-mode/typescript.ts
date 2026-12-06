import { z } from 'zod';
import type { ToolDef } from '../catalog';

type JsonSchema = {
  type?: string | string[];
  enum?: unknown[];
  const?: unknown;
  anyOf?: JsonSchema[];
  oneOf?: JsonSchema[];
  allOf?: JsonSchema[];
  items?: JsonSchema;
  properties?: Record<string, JsonSchema>;
  required?: string[];
  additionalProperties?: boolean | JsonSchema;
  format?: string;
  description?: string;
};

const IDENTIFIER = /^[A-Za-z_$][\w$]*$/;

function key(name: string): string {
  return IDENTIFIER.test(name) ? name : JSON.stringify(name);
}

function indent(text: string, depth: number): string {
  return text.replace(/\n/g, `\n${'  '.repeat(depth)}`);
}

function union(parts: string[]): string {
  const unique = [...new Set(parts)];
  return unique.length === 0 ? 'never' : unique.join(' | ');
}

/** Converts the JSON Schema subset produced by zod into a readable TypeScript type. */
export function schemaToTs(schema: JsonSchema | boolean | undefined, depth = 0): string {
  if (schema === undefined || schema === true) return 'unknown';
  if (schema === false) return 'never';
  if (schema.const !== undefined) return JSON.stringify(schema.const);
  if (schema.enum) return union(schema.enum.map((value) => JSON.stringify(value)));
  const variants = schema.anyOf ?? schema.oneOf;
  if (variants) return union(variants.map((variant) => wrap(schemaToTs(variant, depth))));
  if (schema.allOf) return schema.allOf.map((part) => wrap(schemaToTs(part, depth))).join(' & ');

  const types = Array.isArray(schema.type) ? schema.type : schema.type ? [schema.type] : [];
  if (types.length > 1) {
    return union(types.map((type) => schemaToTs({ ...schema, type }, depth)));
  }
  switch (types[0]) {
    case 'string':
      return schema.format ? `string /* ${schema.format} */` : 'string';
    case 'number':
    case 'integer':
      return 'number';
    case 'boolean':
      return 'boolean';
    case 'null':
      return 'null';
    case 'array':
      return `Array<${schemaToTs(schema.items, depth)}>`;
    case 'object':
      return objectToTs(schema, depth);
    default:
      return schema.properties ? objectToTs(schema, depth) : 'unknown';
  }
}

function wrap(type: string): string {
  return type.includes(' | ') || type.includes(' & ') ? `(${type})` : type;
}

function objectToTs(schema: JsonSchema, depth: number): string {
  const properties = Object.entries(schema.properties ?? {});
  const required = new Set(schema.required ?? []);
  const lines = properties.map(([name, value]) => {
    const doc = value.description ? `/** ${value.description.replace(/\*\//g, '* /')} */\n` : '';
    const optional = required.has(name) ? '' : '?';
    return `${doc}${key(name)}${optional}: ${schemaToTs(value, depth + 1)};`;
  });
  const extra = schema.additionalProperties;
  if (extra && extra !== true) lines.push(`[key: string]: ${schemaToTs(extra, depth + 1)};`);
  if (lines.length === 0) return extra === true || extra ? 'Record<string, unknown>' : '{}';
  return `{\n  ${indent(lines.join('\n'), 1)}\n}`;
}

function toTs(schema: z.ZodType, io: 'input' | 'output'): string {
  const json = z.toJSONSchema(schema, { io, unrepresentable: 'any' }) as JsonSchema;
  return schemaToTs(json);
}

/** One `centurion.<tool>(input): Promise<output>` declaration per enabled operation. */
export function declarationFor(def: ToolDef): string {
  const access = def.readOnly
    ? 'read-only'
    : def.limit === 'export'
      ? 'writes an export file'
      : 'creates a proposal';
  return [
    `/** ${def.description} (${access}) */`,
    `${def.name}(input: ${indent(toTs(def.inputSchema, 'input'), 1)}): Promise<${indent(toTs(def.outputSchema, 'output'), 1)}>;`,
  ].join('\n');
}

export function declarations(defs: ToolDef[]): string {
  const body = defs.map(declarationFor).join('\n\n');
  return `declare const centurion: {\n  ${indent(body, 1)}\n};`;
}
