import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const filesIn = (root: string) =>
  readdirSync(root, { recursive: true })
    .map((name) => join(root, String(name)))
    .filter((path) => statSync(path).isFile());
const read = (path: string) => readFileSync(path, 'utf8');

/** Checks dist/ as committed. Run `npm run build` first after changing the source. */
describe('the export', () => {
  const files = filesIn('dist');

  it('ships the null configuration', () => {
    expect(JSON.parse(read('dist/config.json'))).toEqual({ chainId: 11155111, contractAddress: null, rpcUrl: null });
  });

  it('contains no test data, wallet access or write calls', () => {
    const text = files.filter((path) => !path.endsWith('.png')).map(read).join('\n');
    const banned = [
      'mock.test',
      '1111111111111111111111111111111111111111',
      'Test card',
      'eth_requestAccounts',
      'eth_sendTransaction',
      'eth_signTypedData',
      'personal_sign',
      'window.ethereum',
    ];
    for (const word of banned) expect(text.includes(word), word).toBe(false);
  });

  it('is built from source that never injects markup or imports a fixture', () => {
    for (const path of filesIn('src')) {
      expect(read(path), path).not.toMatch(/innerHTML|from ['"][^'"]*test\//i);
    }
  });

  it('uses relative assets that exist, and stays small', () => {
    const assets = [...read('dist/index.html').matchAll(/(?:src|href)="([^"]+)"/g)].map((match) => match[1]!);
    expect(assets.length).toBeGreaterThanOrEqual(3);
    for (const asset of [...assets, './og.png']) {
      expect(asset.startsWith('./'), asset).toBe(true);
      expect(existsSync(join('dist', asset)), asset).toBe(true);
    }
    expect(files.reduce((sum, path) => sum + statSync(path).size, 0)).toBeLessThan(2_000_000);
  });
});
