import fastJsonStringify from 'fast-json-stringify';
import type { FastifyInstance } from 'fastify';

type StringifyOptions = NonNullable<Parameters<typeof fastJsonStringify>[1]>;

/** Sammelt alle über `$ref` erreichbaren Einträge aus `shared`; der Schlüssel ist der Teil vor `#`. */
export function referencedSchemas(schema: unknown, shared: Record<string, unknown>): Record<string, unknown> {
  const found: Record<string, unknown> = {};
  const own = typeof schema === 'object' && schema !== null ? (schema as { $id?: unknown }).$id : undefined;
  if (typeof own === 'string') found[own] = undefined;
  const queue: unknown[] = [schema];
  while (queue.length > 0) {
    const node = queue.pop();
    if (Array.isArray(node)) {
      queue.push(...node);
    } else if (typeof node === 'object' && node !== null) {
      for (const [key, value] of Object.entries(node)) {
        if (key === '$ref' && typeof value === 'string') {
          const name = value.split('#')[0] ?? '';
          if (name && !(name in found) && name in shared) {
            found[name] = shared[name];
            queue.push(shared[name]);
          }
        } else {
          queue.push(value);
        }
      }
    }
  }
  if (typeof own === 'string') delete found[own];
  return found;
}

/**
 * Fastify prüft beim Standard-Serializer je Antwortschema alle gemeinsamen Schemas neu.
 * Dieser Compiler übergibt nur die tatsächlich referenzierten Schemas.
 */
export function useLeanSerializers(app: FastifyInstance): void {
  app.setSerializerCompiler(({ schema }) =>
    fastJsonStringify(schema as Parameters<typeof fastJsonStringify>[0], {
      schema: referencedSchemas(schema, app.getSchemas()) as StringifyOptions['schema'],
    }),
  );
}
