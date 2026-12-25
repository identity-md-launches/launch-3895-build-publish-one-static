import { readFile } from 'node:fs/promises';
import { extname, join } from 'node:path';
import type { Page } from '@playwright/test';
import { MOCK_CONTRACT, MOCK_RPC_URL, MockRpc } from '../support/mock-rpc.ts';

/** A subpath, as on an IPFS gateway, so absolute asset URLs would fail here. */
export const SITE = 'https://viewer.test/ipfs/export/';

const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript',
  '.css': 'text/css',
  '.json': 'application/json',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
};

export interface Site {
  /** Everything requested other than the export's own files. */
  outside: string[];
  /** Console errors, page errors and Content-Security-Policy violations. */
  problems: string[];
}

/**
 * Serves dist/ exactly as built. Only config.json can be replaced, and only inside the test
 * browser. A request to anywhere but the export or the mock RPC is recorded and refused.
 */
export async function openSite(page: Page, options: { hash?: string; rpc?: MockRpc; config?: unknown } = {}): Promise<Site> {
  const site: Site = { outside: [], problems: [] };
  page.on('console', (message) => {
    if (message.type() === 'error') site.problems.push(message.text());
  });
  page.on('pageerror', (error) => site.problems.push(String(error)));

  const { rpc } = options;
  const config =
    options.config ?? (rpc ? { chainId: 11155111, contractAddress: MOCK_CONTRACT, rpcUrl: MOCK_RPC_URL } : undefined);
  const cors = {
    'access-control-allow-origin': '*',
    'access-control-allow-headers': 'content-type',
    'access-control-expose-headers': 'retry-after',
  };

  await page.route('**/*', async (route) => {
    const request = route.request();
    const url = request.url();
    if (url.startsWith(SITE)) {
      const path = new URL(url).pathname.slice(new URL(SITE).pathname.length) || 'index.html';
      if (path === 'config.json' && config !== undefined) return route.fulfill({ json: config });
      const body = await readFile(join('dist', path)).catch(() => null);
      if (!body) return route.fulfill({ status: 404, body: '' });
      return route.fulfill({ body, contentType: TYPES[extname(path)] ?? 'application/octet-stream' });
    }
    site.outside.push(url);
    if (!rpc || url !== MOCK_RPC_URL) return route.abort();
    if (request.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: cors });
    const { id, method, params } = request.postDataJSON();
    const reply = await rpc.reply(method, params);
    if ('hang' in reply) return;
    if ('drop' in reply) return route.abort();
    // The page may have aborted the request while the mock was thinking.
    const fulfill = 'status' in reply
      ? route.fulfill({ status: reply.status, body: reply.body ?? '', headers: { ...cors, ...reply.headers } })
      : route.fulfill({ json: { jsonrpc: '2.0', id, ...reply }, headers: cors });
    return fulfill.catch(() => undefined);
  });
  await page.goto(SITE + (options.hash ?? ''));
  return site;
}

export const horizontalOverflow = (page: Page) =>
  page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
