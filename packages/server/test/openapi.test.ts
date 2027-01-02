import fs from 'node:fs';
import path from 'node:path';
import SwaggerParser from '@apidevtools/swagger-parser';
import { expect, test } from 'vitest';
import { generateOpenApi } from '../src/openapi';

const committed = path.join(__dirname, '..', 'openapi.json');

test('the committed openapi.json is up to date', async () => {
  const spec = await generateOpenApi();
  expect(JSON.parse(fs.readFileSync(committed, 'utf8')), 'openapi.json ist veraltet: npm run openapi -w @mosaix/server').toEqual(spec);
});

test('the description is valid OpenAPI 3.1', async () => {
  const spec = await generateOpenApi();
  await expect(SwaggerParser.validate(structuredClone(spec) as never)).resolves.toBeTruthy();
  expect(spec.openapi).toBe('3.1.0');
});

test('every api route is described with an operationId and a 401 response', async () => {
  const spec = (await generateOpenApi()) as { paths: Record<string, Record<string, { operationId?: string; responses?: Record<string, unknown> }>> };
  const ops = Object.entries(spec.paths).flatMap(([p, methods]) => Object.entries(methods).map(([m, op]) => ({ key: `${m.toUpperCase()} ${p}`, op })));
  const expected = [
    'GET /api/health', 'GET /api/books', 'POST /api/books', 'POST /api/books/{id}/open', 'POST /api/books/{id}/close', 'PUT /api/books/{id}/password',
    'GET /api/books/{id}/accounts', 'POST /api/books/{id}/accounts', 'PATCH /api/books/{id}/accounts/{accountId}', 'DELETE /api/books/{id}/accounts/{accountId}', 'POST /api/books/{id}/accounts/{accountId}/merge',
    'GET /api/books/{id}/categories', 'POST /api/books/{id}/categories', 'PATCH /api/books/{id}/categories/{categoryId}',
    'POST /api/books/{id}/categories/{categoryId}/merge', 'DELETE /api/books/{id}/categories/{categoryId}',
    'GET /api/books/{id}/transactions', 'POST /api/books/{id}/transactions/batch',
    'POST /api/books/{id}/transactions/combine-check', 'POST /api/books/{id}/transactions/combine', 'POST /api/books/{id}/transactions/{transactionId}/separate',
    'POST /api/books/{id}/transactions/duplicate-check', 'GET /api/books/{id}/transactions/{transactionId}/duplicate-candidates', 'POST /api/books/{id}/transactions/merge-duplicate',
    'POST /api/books/{id}/undo', 'POST /api/books/{id}/redo', 'GET /api/books/{id}/history',
    'POST /api/books/{id}/imports', 'POST /api/books/{id}/imports/{importId}/preview',
    'POST /api/books/{id}/imports/{importId}/commit', 'POST /api/books/{id}/imports/{importId}/portfolio', 'DELETE /api/books/{id}/imports/{importId}',
    'GET /api/books/{id}/reports/months', 'GET /api/books/{id}/reports/overview', 'GET /api/books/{id}/reports/trend', 'GET /api/books/{id}/reports/flow', 'GET /api/books/{id}/reports/wealth',
    'GET /api/books/{id}/bank-accounts', 'POST /api/books/{id}/bank-accounts', 'PATCH /api/books/{id}/bank-accounts/{bankAccountId}', 'DELETE /api/books/{id}/bank-accounts/{bankAccountId}', 'PUT /api/books/{id}/bank-accounts/order',
    'GET /api/books/{id}/balances', 'PUT /api/books/{id}/balances/{month}/{bankAccountId}', 'GET /api/books/{id}/balances/{month}/split', 'PUT /api/books/{id}/balances/{month}/split',
    'POST /api/books/{id}/balances/{month}/correction', 'PUT /api/books/{id}/balances/{month}/{bankAccountId}/statement',
    'GET /api/books/{id}/bank-accounts/{bankAccountId}/merge/{targetId}', 'POST /api/books/{id}/bank-accounts/{bankAccountId}/merge',
    'GET /api/books/{id}/transfer-category', 'PUT /api/books/{id}/transfer-category',
    'GET /api/books/{id}/transactions/{transactionId}/interest', 'PUT /api/books/{id}/transactions/{transactionId}/interest',
    'GET /api/books/{id}/deposits', 'GET /api/books/{id}/deposits/due', 'GET /api/books/{id}/deposits/candidates', 'GET /api/books/{id}/deposits/{depositId}',
    'POST /api/books/{id}/deposits', 'PUT /api/books/{id}/deposits/{depositId}', 'DELETE /api/books/{id}/deposits/{depositId}',
    'POST /api/books/{id}/deposits/{depositId}/split/preview', 'POST /api/books/{id}/deposits/{depositId}/split',
    'POST /api/books/{id}/deposits/{depositId}/to-savings',
    'POST /api/books/{id}/deposits/{depositId}/virtual-opening',
    'POST /api/books/{id}/savings/{bankAccountId}/to-deposit',
    'PUT /api/books/{id}/deposits/bookings/{transactionId}/shares',
    'PUT /api/books/{id}/deposits/{depositId}/stands/{month}', 'PUT /api/books/{id}/deposits/{depositId}/links/{transactionId}',
    'DELETE /api/books/{id}/deposits/{depositId}/links/{transactionId}', 'GET /api/books/{id}/savings/{bankAccountId}', 'GET /api/books/{id}/savings/{bankAccountId}/candidates',
    'GET /api/books/{id}/portfolio',
    'GET /api/books/{id}/portfolio/missing',
    'GET /api/books/{id}/portfolio/options',
    'GET /api/books/{id}/portfolio/securities/{securityId}',
    'PUT /api/books/{id}/portfolio/securities/{securityId}',
    'DELETE /api/books/{id}/portfolio/securities/{securityId}',
    'POST /api/books/{id}/portfolio/securities/{securityId}/merge',
    'PUT /api/books/{id}/portfolio/securities/{securityId}/invest',
    'PUT /api/books/{id}/portfolio/securities/{securityId}/prices/{month}',
    'POST /api/books/{id}/portfolio/trades',
    'PUT /api/books/{id}/portfolio/trades/{tradeId}',
    'DELETE /api/books/{id}/portfolio/trades/{tradeId}',
    'GET /api/books/{id}/portfolio/trades/{tradeId}/candidates',
    'PUT /api/books/{id}/portfolio/trades/{tradeId}/link',
    'POST /api/books/{id}/portfolio/depots',
    'PUT /api/books/{id}/portfolio/depots/{depotId}',
    'DELETE /api/books/{id}/portfolio/depots/{depotId}',
    'POST /api/books/{id}/statement-imports', 'POST /api/books/{id}/statement-imports/{importId}/files',
    'DELETE /api/books/{id}/statement-imports/{importId}/files/{index}', 'GET /api/books/{id}/statement-imports/{importId}/accounts',
    'POST /api/books/{id}/statement-imports/{importId}/preview', 'POST /api/books/{id}/statement-imports/{importId}/commit', 'POST /api/books/{id}/statement-imports/{importId}/drafts/{sha256}/accept',
    'POST /api/books/{id}/statement-imports/{importId}/group',
    'GET /api/books/{id}/statement-imports/{importId}/confirmations', 'POST /api/books/{id}/statement-imports/{importId}/confirmations/check',
    'DELETE /api/books/{id}/statement-imports/{importId}/confirmations/{sha256}',
    'GET /api/books/{id}/statement-imports/{importId}/documents/accounts', 'POST /api/books/{id}/statement-imports/{importId}/documents/plan',
    'DELETE /api/books/{id}/statement-imports/{importId}/documents/{sha256}',
    'DELETE /api/books/{id}/statement-imports/{importId}',
    'GET /api/books/{id}/suggestion-rules', 'POST /api/books/{id}/suggestion-rules', 'PUT /api/books/{id}/suggestion-rules/{ruleId}',
    'DELETE /api/books/{id}/suggestion-rules/{ruleId}', 'POST /api/books/{id}/suggestion-rules/disabled',
    'GET /api/books/{id}/exports/years', 'GET /api/books/{id}/exports/{year}/summary', 'GET /api/books/{id}/exports/{year}/preview', 'GET /api/books/{id}/exports/{year}/file',
    'GET /api/assistant', 'PUT /api/assistant', 'GET /api/books/{id}/assistant', 'POST /api/books/{id}/assistant/messages', 'POST /api/books/{id}/assistant/cancel',
    'POST /api/books/{id}/assistant/clear', 'POST /api/books/{id}/assistant/messages/{messageId}/discard', 'PUT /api/books/{id}/assistant/scope', 'DELETE /api/books/{id}/assistant/memory/{noteId}', 'POST /api/books/{id}/assistant/sample',
    'POST /api/books/{id}/assistant/balance-preview', 'PUT /api/books/{id}/assistant/obscure',
  ];
  expect(ops.map((o) => o.key).sort()).toEqual([...expected].sort());
  for (const { key, op } of ops) {
    expect(op.operationId, key).toMatch(/^[a-z][A-Za-z]+$/);
    expect(Object.keys(op.responses ?? {}), key).toContain('401');
  }
  expect(new Set(ops.map((o) => o.op.operationId)).size).toBe(ops.length);
});

test('deleting a security is described with what it removes and what it keeps', async () => {
  const spec = (await generateOpenApi()) as { paths: Record<string, Record<string, { summary?: string }>> };
  expect(spec.paths['/api/books/{id}/portfolio/securities/{securityId}']?.['delete']?.summary)
    .toBe('Löscht ein Wertpapier samt Vorgängen und Kursen. Buchungen bleiben.');
});
