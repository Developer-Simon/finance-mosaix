import { expect, test } from 'vitest';
import { assistantLaunch } from '../src/main/assistant-launch';

test('inside Flatpak the proxy starts through flatpak run with an empty env', () => {
  expect(assistantLaunch({ execPath: '/app/finance-mosaix', proxyPath: '/app/asar/mcp-proxy.js', flatpakId: 'io.github.developer_simon.finance_mosaix' })).toEqual({
    command: 'flatpak',
    args: [
      'run',
      '--env=ELECTRON_RUN_AS_NODE=1',
      '--command=/app/finance-mosaix',
      'io.github.developer_simon.finance_mosaix',
      '/app/asar/mcp-proxy.js',
    ],
    env: {},
  });
});

test('outside Flatpak the executable runs the proxy as Node', () => {
  expect(assistantLaunch({ execPath: '/opt/mosaix/finance-mosaix', proxyPath: '/opt/mosaix/resources/app.asar/out/main/mcp-proxy.js', flatpakId: undefined })).toEqual({
    command: '/opt/mosaix/finance-mosaix',
    args: ['/opt/mosaix/resources/app.asar/out/main/mcp-proxy.js'],
    env: { ELECTRON_RUN_AS_NODE: '1' },
  });
});
