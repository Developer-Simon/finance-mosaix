import Fastify from 'fastify';
import { expect, test } from 'vitest';
import { referencedSchemas, useLeanSerializers } from '../src/serializer';

const shared = {
  A: { $id: 'A', type: 'object', properties: { b: { $ref: 'B#' } } },
  B: { $id: 'B', type: 'object', properties: { c: { type: 'array', items: { $ref: 'C#' } } } },
  C: { $id: 'C', type: 'object', properties: { n: { type: 'integer' } } },
  Unused: { $id: 'Unused', type: 'string' },
};

test('collects direct and indirect refs only', () => {
  expect(Object.keys(referencedSchemas({ $ref: 'A#' }, shared)).sort()).toEqual(['A', 'B', 'C']);
  expect(referencedSchemas({ type: 'string' }, shared)).toEqual({});
});

test('ends on circular refs and skips the own $id', () => {
  const loop = {
    X: { $id: 'X', type: 'object', properties: { y: { $ref: 'Y#' } } },
    Y: { $id: 'Y', type: 'object', properties: { x: { $ref: 'X#' } } },
  };
  expect(Object.keys(referencedSchemas({ $ref: 'X#' }, loop)).sort()).toEqual(['X', 'Y']);
  expect(Object.keys(referencedSchemas(loop.X, loop))).toEqual(['Y']);
});

test('serializes nested refs and drops unknown fields', async () => {
  const app = Fastify();
  useLeanSerializers(app);
  for (const schema of Object.values(shared)) app.addSchema(schema);
  app.get('/x', { schema: { response: { 200: { $ref: 'A#' } } } }, async () => ({ b: { c: [{ n: 1, secret: 2 }] } }));
  app.get('/own', { schema: { response: { 200: shared.C } } }, async () => ({ n: 3 }));
  expect((await app.inject('/x')).json()).toEqual({ b: { c: [{ n: 1 }] } });
  expect((await app.inject('/own')).json()).toEqual({ n: 3 });
});
