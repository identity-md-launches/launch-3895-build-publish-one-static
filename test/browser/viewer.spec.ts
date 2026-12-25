import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import {
  encodeAddress,
  encodeListing,
  encodeString,
  encodeUint,
  MOCK_BROKER,
  MOCK_CONTRACT,
  MOCK_OWNER,
  MOCK_RPC_URL,
  MOCK_SELLER,
  mockMetadata,
  MockRpc,
  nonexistent,
  ok,
  outOfGas,
  tokenUri,
} from '../support/mock-rpc.ts';
import { horizontalOverflow, openSite } from './site.ts';

const status = (page: Page) => page.getByRole('region', { name: 'Status' });
const card = (page: Page, id: number) => page.getByRole('listitem').filter({ has: page.locator(`[data-piece="${id}"]`) });
const field = (page: Page, label: string) => page.locator('.facts > div').filter({ has: page.getByText(label, { exact: true }) });

test.describe('as published, with null values', () => {
  test('says so, shows empty frames and asks nothing of any chain', async ({ page }) => {
    const site = await openSite(page);
    await expect(status(page)).toContainText('Deployment not configured');
    await expect(page.locator('.card')).toHaveCount(12);
    await expect(page.locator('.frame img')).toHaveCount(0);
    for (const hash of ['#/piece/61', '#/about', '#/lune/hat/page/2']) {
      await page.evaluate((next) => (location.hash = next), hash);
      await expect(page.locator('h1')).toBeVisible();
    }
    await page.evaluate(() => (location.hash = '#/piece/61'));
    await expect(status(page)).toContainText('Deployment not configured');
    const text = await page.locator('main').innerText();
    expect(text).not.toMatch(/MINTED|0x[0-9a-f]{4}|minted yet|\d+ \/ 360/i);
    await expect(page.locator('a[href*="etherscan"]')).toHaveCount(0);
    expect(site.outside).toEqual([]);
    expect(site.problems).toEqual([]);
  });

  test('stays unconfigured, with reasons, when a value is missing or invalid', async ({ page }) => {
    const site = await openSite(page, {
      config: { chainId: 11155111, contractAddress: '0x1234', rpcUrl: 'http://rpc.mock.test' },
    });
    await expect(status(page)).toContainText('Deployment not configured');
    await expect(status(page)).toContainText('contractAddress is not a valid address');
    await expect(status(page)).toContainText('rpcUrl must start with https://');
    expect(site.outside).toEqual([]);
  });
});

test.describe('navigation', () => {
  test('pages, filters and jumps', async ({ page }) => {
    await openSite(page);
    const top = page.getByRole('navigation', { name: 'Pages, top' });
    const results = page.locator('#results');
    await expect(results).toHaveText('Pieces 1–12');
    await top.getByRole('button', { name: 'Next page' }).click();
    await expect(results).toHaveText('Pieces 13–24');
    await top.getByRole('button', { name: 'Last page' }).click();
    await expect(results).toHaveText('Pieces 349–360');
    await expect(top.getByRole('button', { name: 'Next page' })).toHaveAttribute('aria-disabled', 'true');
    await top.getByRole('button', { name: 'Previous page' }).click();
    await expect(results).toHaveText('Pieces 337–348');
    await top.getByRole('button', { name: 'First page' }).click();
    await expect(results).toHaveText('Pieces 1–12');

    await page.getByRole('navigation', { name: 'Lune' }).getByRole('link', { name: 'Hat' }).click();
    await expect(results).toHaveText('Pieces 61–72');
    await expect(top).toContainText('1 of 10');

    const input = page.getByLabel('Piece number, 1–360');
    for (const bad of ['0', '361', '1.5', 'abc', '']) {
      await input.fill(bad);
      await input.press('Enter');
      await expect(page.getByRole('alert')).toHaveText('Enter a piece number from 1 to 360.');
      await expect(input).toBeFocused();
      await expect(input).toHaveAttribute('aria-invalid', 'true');
    }
    await input.fill('61');
    await input.press('Enter');
    await expect(page).toHaveURL(/#\/piece\/61$/);
    await expect(page.locator('h1')).toBeFocused();
    await expect(page.locator('.piece-head')).toContainText('Degree 60, Hat lune');
    await expect(page).toHaveTitle(/^Piece 61/);
    await page.goBack();
    await expect(page.locator('[data-piece="61"]')).toBeFocused();
  });

  test('works from the keyboard alone', async ({ page, browserName }) => {
    await openSite(page);
    await expect(page.locator('.card')).toHaveCount(12);
    await page.keyboard.press('Tab');
    await expect(page.getByRole('link', { name: 'Skip to content' })).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(page.locator('main')).toBeFocused();
    expect(page.url()).not.toContain('#main');

    await page.keyboard.press('ArrowRight');
    await expect(page.locator('#results')).toHaveText('Pieces 13–24');
    await page.keyboard.press('ArrowLeft');
    await expect(page.locator('#results')).toHaveText('Pieces 1–12');

    await page.locator('[data-piece="1"]').focus();
    await page.keyboard.press('ArrowRight');
    await expect(page.locator('[data-piece="2"]')).toBeFocused();
    await page.keyboard.press('End');
    await expect(page.locator('[data-piece="12"]')).toBeFocused();
    await page.keyboard.press('ArrowRight');
    await expect(page.locator('[data-piece="13"]')).toBeFocused();
    await page.keyboard.press('ArrowLeft');
    await expect(page.locator('[data-piece="12"]')).toBeFocused();
    await page.keyboard.press('Home');
    await page.keyboard.press('ArrowDown');
    const below = Number(await page.evaluate(() => (document.activeElement as HTMLElement).dataset.piece));
    expect(below).toBeGreaterThan(2);
    await page.keyboard.press('Enter');
    await expect(page.locator('h1')).toHaveText(`Piece ${below}`);
    await expect(page.locator('h1')).toBeFocused();
    await page.keyboard.press('ArrowRight');
    await expect(page.locator('h1')).toHaveText(`Piece ${below + 1}`);
    if (browserName === 'chromium') {
      await page.locator('.piece-nav a').first().focus();
      const outline = await page.evaluate(() => getComputedStyle(document.activeElement!).outlineStyle);
      expect(outline).toBe('solid');
    }
  });

  test('refuses pieces 0 and 361 without asking the chain about them', async ({ page }) => {
    const rpc = new MockRpc();
    await openSite(page, { rpc, hash: '#/piece/0' });
    await expect(page.locator('h1')).toHaveText('No such piece');
    await page.evaluate(() => (location.hash = '#/piece/361'));
    await expect(page.locator('main')).toContainText('Enter a piece number from 1 to 360');
    expect(rpc.calls.filter((call) => call.id !== undefined)).toEqual([]);
  });
});

test.describe('configured, against a mock RPC', () => {
  test('stops before token reads on the wrong chain, missing code and wrong identity', async ({ page }) => {
    const cases: [string, string, unknown][] = [
      ['eth_chainId', 'This RPC is not Sepolia (11155111)', '0x1'],
      ['eth_getCode', 'No contract at the configured address on Sepolia', '0x'],
      ['name', 'This address is not the WWD2 edition', encodeString('Another collection')],
      ['totalSupply', 'Mint status unknown', '0x'],
      ['totalSupply', 'Mint status unknown', encodeUint(361)],
    ];
    for (const [fn, title, result] of cases) {
      const rpc = new MockRpc((call) => ((call.fn ?? call.method) === fn ? ok(result) : undefined));
      await openSite(page, { rpc });
      await expect(status(page).getByRole('heading')).toHaveText(title);
      await expect(page.getByRole('status')).toContainText(title);
      await expect(card(page, 1)).toContainText('Mint status unknown');
      await expect(page.locator('main')).not.toContainText('UNMINTED');
      expect(rpc.calls.some((call) => call.id !== undefined)).toBe(false);
      await page.unrouteAll({ behavior: 'ignoreErrors' });
      await page.goto('about:blank');
    }
  });

  test('labels supply 0 and 360', async ({ page }) => {
    const rpc = new MockRpc();
    rpc.supply = 0;
    await openSite(page, { rpc });
    await expect(status(page)).toContainText('No pieces minted yet (0 / 360)');
    await expect(card(page, 1)).toContainText('UNMINTED PREVIEW');
    rpc.supply = 360;
    rpc.block = 5001;
    await page.getByRole('button', { name: 'Refresh at a new block' }).click();
    await expect(status(page)).toContainText('360 / 360 minted');
    await expect(status(page)).toContainText('As of Sepolia block 5001');
    await expect(card(page, 1)).toContainText('MINTED');
    await expect(card(page, 1)).not.toContainText('UNMINTED');
  });

  test('draws art only in img elements, lazily, two calls at a time', async ({ page }) => {
    let active = 0;
    let peak = 0;
    const rpc = new MockRpc(async (call) => {
      if (call.fn !== 'svg' && call.fn !== 'tokenURI') return undefined;
      peak = Math.max(peak, ++active);
      await new Promise((resolve) => setTimeout(resolve, 60));
      active--;
      return undefined;
    });
    rpc.supply = 6;
    const site = await openSite(page, { rpc });
    await expect(card(page, 1).locator('img')).toHaveAttribute('src', /^data:image\/svg\+xml;base64,/);
    await expect(card(page, 1).locator('img')).toHaveAttribute('alt', 'Piece 1 of 360, degree 0, Turtle lune');
    await expect(card(page, 7).locator('img')).toHaveAttribute('alt', /unminted preview$/);
    expect(await card(page, 1).locator('img').evaluate((img: HTMLImageElement) => img.naturalWidth)).toBeGreaterThan(0);
    expect(peak).toBeLessThanOrEqual(2);
    const ids = new Set(rpc.calls.flatMap((call) => call.id ?? []));
    expect(Math.max(...ids)).toBeLessThanOrEqual(12);
    await expect(page.locator('main svg, object, iframe, embed')).toHaveCount(0);
    expect(new Set(site.outside)).toEqual(new Set([MOCK_RPC_URL]));
    expect(site.problems).toEqual([]);
  });

  test('shows a minted piece in escrow with separate owner, seller and exact price', async ({ page }) => {
    const rpc = new MockRpc((call) => {
      if (call.fn === 'listings') return ok(encodeListing(MOCK_SELLER, 1234567890120000n));
      if (call.fn === 'ownerOf') return ok(encodeAddress(MOCK_CONTRACT));
      return undefined;
    });
    await openSite(page, { rpc, hash: '#/piece/61' });
    await expect(page.locator('.piece-head')).toContainText('MINTED');
    await expect(field(page, 'Owner')).toContainText('Contract escrow');
    await expect(field(page, 'Listing')).toContainText('0.00123456789012 ETH');
    const link = (address: string) => page.locator(`.facts a[href="https://sepolia.etherscan.io/address/${address}"]`);
    await expect(link(MOCK_CONTRACT)).toHaveCount(1);
    await expect(link(MOCK_SELLER)).toHaveCount(1);
    await expect(link(MOCK_BROKER)).toHaveCount(1);
    await expect(page.getByRole('link', { name: 'Piece 61 on Sepolia Etherscan' })).toHaveAttribute(
      'href',
      `https://sepolia.etherscan.io/nft/${MOCK_CONTRACT}/61`,
    );
    await expect(page.locator('.metadata')).toContainText('61 (the piece number, not the degree)');
  });

  test('routes a confirmed zero broker to the treasury, without a link', async ({ page }) => {
    const rpc = new MockRpc((call) => (call.fn === 'originalBroker' ? ok(encodeUint(0)) : undefined));
    await openSite(page, { rpc, hash: '#/piece/5' });
    await expect(field(page, 'Original broker').first()).toContainText('5.5% broker share of every resale goes to the treasury');
    await expect(page.locator('a[href*="0x0000000000"]')).toHaveCount(0);
    await expect(field(page, 'Listing')).toContainText('Not listed');
  });

  test('omits owner, broker, listing and token link from an unminted preview', async ({ page }) => {
    const rpc = new MockRpc();
    await openSite(page, { rpc, hash: '#/piece/101' });
    await expect(page.locator('.piece-head')).toContainText('UNMINTED PREVIEW');
    await expect(page.locator('.piece-art img')).toBeVisible();
    await expect(page.locator('.frame .badge')).toHaveCount(0);
    await expect(page.locator('.facts')).toHaveCount(0);
    await expect(page.locator('a[href*="/nft/"]')).toHaveCount(0);
    expect(rpc.calls.filter((call) => call.id !== undefined).map((call) => call.fn)).toEqual(['svg']);
  });

  test('falls back to svg when metadata fails, then recovers on Retry', async ({ page }) => {
    let capped = true;
    const rpc = new MockRpc((call) => (capped && call.fn === 'tokenURI' ? outOfGas() : undefined));
    await openSite(page, { rpc, hash: '#/piece/5' });
    await expect(page.locator('.piece-head')).toContainText('MINTED');
    await expect(page.locator('.piece-head')).toContainText('METADATA UNAVAILABLE');
    await expect(page.locator('.piece-art img')).toHaveAttribute('alt', /metadata unavailable$/);
    await expect(page.locator('.metadata')).not.toContainText('Meridian');
    await expect(field(page, 'Owner').getByRole('link')).toHaveText(MOCK_OWNER);
    capped = false;
    await page.getByRole('button', { name: 'Retry metadata' }).click();
    await expect(page.locator('.metadata')).toContainText('Test metadata for piece 5.');
    await expect(page.locator('.piece-head')).not.toContainText('METADATA UNAVAILABLE');
  });

  test('keeps verified state when both art calls fail or the image is hostile', async ({ page }) => {
    const hostile = '<svg xmlns="http://www.w3.org/2000/svg" onload="window.pwned=1"><script>window.pwned=1</script></svg>';
    const rpc = new MockRpc((call) => {
      if (call.fn === 'tokenURI') return ok(encodeString(tokenUri(mockMetadata(5, `data:image/svg+xml;base64,${btoa(hostile)}`))));
      if (call.fn === 'svg') return ok(encodeString(hostile));
      return undefined;
    });
    await openSite(page, { rpc, hash: '#/piece/5' });
    await expect(page.locator('.frame')).toHaveText('Image unavailable');
    await expect(page.locator('.piece-head')).toContainText('MINTED');
    await expect(page.getByRole('button', { name: 'Retry image' })).toBeVisible();
    await expect(field(page, 'Owner').getByRole('link')).toHaveText(MOCK_OWNER);
    expect(await page.evaluate(() => 'pwned' in window)).toBe(false);
  });

  test('shows hostile metadata text as text', async ({ page }) => {
    const name = '<img src=x onerror="window.pwned=1">';
    const rpc = new MockRpc((call) =>
      call.fn === 'tokenURI' ? ok(encodeString(tokenUri({ ...mockMetadata(5), name }))) : undefined,
    );
    const site = await openSite(page, { rpc, hash: '#/piece/5' });
    await expect(page.locator('.metadata')).toContainText(name);
    await expect(page.locator('.metadata img')).toHaveCount(0);
    expect(await page.evaluate(() => 'pwned' in window)).toBe(false);
    expect(site.problems).toEqual([]);
  });

  test('keeps owner, broker and listing failures separate and unknown', async ({ page }) => {
    let broken = true;
    const rpc = new MockRpc((call) => (broken && (call.fn === 'listings' || call.fn === 'ownerOf') ? ok('0x') : undefined));
    await openSite(page, { rpc, hash: '#/piece/5' });
    await expect(field(page, 'Listing')).toContainText('Listing unknown.');
    await expect(field(page, 'Listing')).not.toContainText(/Not listed|0 ETH/);
    await expect(field(page, 'Owner')).toContainText('Owner unknown.');
    await expect(field(page, 'Original broker').first().getByRole('link')).toHaveText(MOCK_BROKER);
    broken = false;
    await page.getByRole('button', { name: 'Retry listing' }).click();
    await expect(field(page, 'Listing')).toContainText('Not listed');
    await expect(field(page, 'Owner')).toContainText('Owner unknown.');
  });

  test('restarts on a contradictory NonexistentToken and never calls the piece unminted', async ({ page }) => {
    const rpc = new MockRpc((call) => (call.fn === 'ownerOf' ? nonexistent(5) : undefined));
    await openSite(page, { rpc, hash: '#/piece/5' });
    await expect(status(page)).toContainText('The contract denies a piece', { timeout: 15_000 });
    await expect(page.locator('main')).not.toContainText('UNMINTED');
    await expect(page.locator('.piece-head')).toContainText('Mint status unknown');
  });

  test('labels earlier data as stale when a refresh fails, and retries at the same block', async ({ page }) => {
    let broken = false;
    const rpc = new MockRpc((call) => (broken && call.fn === 'totalSupply' ? ok('0x') : undefined));
    await openSite(page, { rpc, hash: '#/piece/5' });
    await expect(field(page, 'Owner').getByRole('link')).toBeVisible();
    broken = true;
    rpc.block = 5010;
    await page.getByRole('button', { name: 'Refresh at a new block' }).click();
    await expect(status(page).getByRole('heading')).toHaveText('Mint status unknown');
    await expect(status(page)).toContainText('Stale: 100 / 360 minted, as of block 5000');
    await expect(page.locator('.piece-head')).toContainText('Stale, block 5000');
    await expect(field(page, 'Owner')).toContainText('Stale, as of block 5000');
    broken = false;
    rpc.block = 5020;
    await page.getByRole('button', { name: 'Retry at block 5010' }).click();
    await expect(status(page)).toContainText('As of Sepolia block 5010');
    await expect(page.locator('main')).not.toContainText('Stale');
  });

  test('ignores a slow reply for a piece the reader has left', async ({ page }) => {
    const rpc = new MockRpc(async (call) => {
      if (call.id !== 5 || call.fn !== 'ownerOf') return undefined;
      await new Promise((resolve) => setTimeout(resolve, 600));
      return ok(encodeAddress(MOCK_SELLER));
    });
    await openSite(page, { rpc, hash: '#/piece/5' });
    await expect(field(page, 'Owner')).toContainText('Reading owner');
    await page.getByRole('link', { name: 'Next piece' }).click();
    await expect(field(page, 'Owner').getByRole('link')).toHaveText(MOCK_OWNER);
    await page.waitForTimeout(800);
    await expect(page.locator('h1')).toHaveText('Piece 6');
    await expect(field(page, 'Owner').getByRole('link')).toHaveText(MOCK_OWNER);
  });

  test('recovers from HTTP 429', async ({ page }) => {
    const rpc = new MockRpc((call, times) => (call.fn === 'totalSupply' && times === 1 ? { status: 429 } : undefined));
    await openSite(page, { rpc });
    await expect(status(page)).toContainText('100 / 360 minted');
    expect(rpc.count('totalSupply')).toBe(2);
  });
});

test.describe('layout and accessibility', () => {
  const views = ['', '#/piece/5', '#/piece/101', '#/piece/0', '#/about'];

  for (const width of [320, 390, 700, 900, 1440]) {
    for (const configured of [false, true]) {
      const name = configured ? 'configured with failing metadata' : 'as published';
      test(`${width}px, ${name}: no horizontal scroll, no axe violations`, async ({ page }) => {
        test.setTimeout(45_000);
        await page.setViewportSize({ width, height: 844 });
        const rpc = configured ? new MockRpc((call) => (call.fn === 'tokenURI' ? outOfGas() : undefined)) : undefined;
        await openSite(page, { ...(rpc ? { rpc } : {}) });
        for (const hash of views) {
          await page.evaluate((next) => (location.hash = next), hash || '#/page/1');
          await expect(page.locator('h1')).toBeVisible();
          if (configured && hash === '#/piece/5') {
            await expect(page.locator('.piece-head')).toContainText('METADATA UNAVAILABLE');
          }
          expect(await horizontalOverflow(page), `${hash} at ${width}`).toBeLessThanOrEqual(0);
          const { violations } = await new AxeBuilder({ page }).analyze();
          expect(violations.map(({ id, nodes }) => [id, nodes.map(({ html }) => html)]), hash).toEqual([]);
        }
      });
    }
  }

  test('keeps every art area at 4:5', async ({ page }) => {
    await openSite(page, { rpc: new MockRpc() });
    await expect(card(page, 1).locator('img')).toBeVisible();
    for (const hash of ['', '#/piece/5']) {
      await page.evaluate((next) => (location.hash = next), hash);
      const ratios = await page.locator('.frame').evaluateAll((frames) =>
        frames.map((frame) => frame.getBoundingClientRect().width / frame.getBoundingClientRect().height),
      );
      for (const ratio of ratios) expect(ratio).toBeCloseTo(0.8, 1);
    }
  });
});
