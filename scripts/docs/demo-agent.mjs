// Fake chat agent for the assistant screenshots. It has no language model.
//
// It connects to the MCP server of the app like Claude Code does, waits for a
// message, suggests categories from a fixed table for all transactions but one,
// and asks in its reply about that one. Runs until it is killed.
//
// Usage: node scripts/docs/demo-agent.mjs '<json>'
// The JSON is the MCP server entry of the app: {"command": ..., "args": [...], "env": {...}}.
// The screenshot script passes the entry it reads from the setup guide.
import { Client } from '@modelcontextprotocol/client';
import { StdioClientTransport } from '@modelcontextprotocol/client/stdio';

// Booking rules for the demo statements: counterparty pattern → category path of the demo book.
const RULES = [
  { match: /Beispiel GmbH/i, path: 'Income > Salary' },
  { match: /Beispiel Verwaltung/i, path: 'Home and Living > Rent and bills' },
  { match: /Bäckerei/i, path: 'Home and Living > Groceries' },
];

const entry = JSON.parse(process.argv[2] ?? '{}');
const client = new Client({ name: 'claude-code', version: '2.1.0' });
const transport = new StdioClientTransport({
  command: entry.command,
  args: entry.args ?? [],
  env: { ...process.env, ...(entry.env ?? {}) },
  stderr: 'inherit',
});

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// A wait for a message can take hours: no request timeout for it.
const LONG_MS = 24 * 60 * 60 * 1000;

/** Text of a tool result; throws on an error result so the loop can retry. */
async function call(name, args = {}) {
  const result = await client.callTool({ name, arguments: args }, { timeout: LONG_MS });
  const text = result.content?.[0]?.text ?? '';
  if (result.isError) throw new Error(`${name}: ${text}`);
  return text;
}

/** Suggestions for the transactions of one message. */
async function answer(message) {
  const open = JSON.parse(await call('get_open_transactions'));
  const byPath = new Map(open.categories.map((c) => [c.path, c.id]));
  const suggestions = [];
  let unsure = null;
  for (const tx of open.transactions) {
    const counterparty = tx.counterparty ?? '';
    const rule = RULES.find((r) => r.match.test(counterparty));
    const categoryId = rule ? byPath.get(rule.path) : undefined;
    if (categoryId === undefined) {
      unsure = tx;
      continue;
    }
    suggestions.push({ ref: tx.ref, categoryId, text: counterparty.slice(0, 80) });
  }
  if (suggestions.length > 0) await call('suggest_bookings', { suggestions });
  const reply = unsure
    ? 'Suggestions are in the review. For the last transaction I am not sure which category fits: which one should it be?'
    : 'Suggestions are in the review.';
  await call('send_reply', { text: reply });
  console.error(`answered "${message}" with ${suggestions.length} suggestions`);
}

async function main() {
  await client.connect(transport);
  for (;;) {
    let text;
    try {
      text = await call('wait_for_message');
    } catch (error) {
      console.error(String(error));
      await wait(1000);
      continue;
    }
    const message = (() => { try { return JSON.parse(text); } catch { return null; } })();
    if (message === null || typeof message.message !== 'string') {
      // No message yet, or the wait is already running: ask again.
      if (/chat session has ended/.test(text)) break;
      await wait(500);
      continue;
    }
    if (message.transactionCount > 0) {
      await answer(message.message);
    } else {
      await call('send_reply', { text: 'Message received.' });
    }
  }
  await client.close();
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
