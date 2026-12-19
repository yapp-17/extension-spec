import { test, expect, chromium, type BrowserContext, type Page } from '@playwright/test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const EXTENSION_PATH = process.env.EXTENSION_PATH!;
const STATUS = '평범한 12월을 보호하고 있습니다.';
const CATEGORIES = ['크리스마스', '커플 콘텐츠', '캐럴', '크리스마스 광고'];

let userDataDir: string;
let context: BrowserContext;
let extId: string;

async function launch() {
  context = await chromium.launchPersistentContext(userDataDir, {
    channel: 'chromium',
    headless: false,
    args: [`--disable-extensions-except=${EXTENSION_PATH}`, `--load-extension=${EXTENSION_PATH}`],
  });
  let [sw] = context.serviceWorkers();
  if (!sw) sw = await context.waitForEvent('serviceworker');
  extId = new URL(sw.url()).host;
}

test.beforeEach(async () => {
  userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'xmas-'));
  await launch();
});

test.afterEach(async () => {
  await context.close().catch(() => {});
});

async function openPopup(): Promise<Page> {
  const page = await context.newPage();
  await page.goto(`chrome-extension://${extId}/popup.html`);
  await expect(page.getByTestId('master-toggle')).toBeVisible();
  return page;
}

async function restart() {
  await context.close();
  await launch();
}

const toggle = (p: Page) => p.getByTestId('master-toggle');
const box = (p: Page, name: string) => p.getByRole('checkbox', { name, exact: true });

async function expectStored(p: Page) {
  await expect
    .poll(() => p.evaluate(async () => Object.keys(await chrome.storage.local.get(null)).length))
    .toBeGreaterThan(0);
}

async function expectState(p: Page, on: boolean, checked: string[]) {
  await expect(toggle(p)).toHaveAttribute('aria-checked', String(on));
  for (const n of CATEGORIES) {
    if (checked.includes(n)) await expect(box(p, n)).toBeChecked();
    else await expect(box(p, n)).not.toBeChecked();
  }
}

test('기본값: 토글 ON, 모두 체크', async () => {
  const p = await openPopup();
  await expectState(p, true, CATEGORIES);
});

test('토글 변경 즉시 chrome.storage.local 에 기록된다', async () => {
  const p = await openPopup();
  await toggle(p).click();
  await expect(toggle(p)).toHaveAttribute('aria-checked', 'false');
  await expectStored(p);
});

test('토글 OFF 가 팝업 재오픈 후 유지된다', async () => {
  const p = await openPopup();
  await toggle(p).click();
  await expect(toggle(p)).toHaveAttribute('aria-checked', 'false');
  await expectStored(p);
  await p.close();
  const p2 = await openPopup();
  await expectState(p2, false, CATEGORIES);
});

test('카테고리 하나 해제가 재오픈 후 유지된다', async () => {
  const p = await openPopup();
  await box(p, '커플 콘텐츠').click();
  await expect(box(p, '커플 콘텐츠')).not.toBeChecked();
  await expectStored(p);
  await p.close();
  const p2 = await openPopup();
  await expectState(p2, true, ['크리스마스', '캐럴', '크리스마스 광고']);
});

test('브라우저 재시작 후에도 설정이 유지된다', async () => {
  const p = await openPopup();
  await toggle(p).click();
  await box(p, '캐럴').click();
  await box(p, '크리스마스 광고').click();
  await expectState(p, false, ['크리스마스', '커플 콘텐츠']);
  await expectStored(p);
  await restart();
  const p2 = await openPopup();
  await expectState(p2, false, ['크리스마스', '커플 콘텐츠']);
  await expect(p2.getByText(STATUS)).toHaveCount(0);
  await expect(p2.getByTestId('status-text')).toHaveText('');
});

test('해제 후 재체크도 저장된다', async () => {
  const p = await openPopup();
  await box(p, '캐럴').click();
  await expect(box(p, '캐럴')).not.toBeChecked();
  await box(p, '캐럴').click();
  await expect(box(p, '캐럴')).toBeChecked();
  await expectStored(p);
  await p.close();
  const p2 = await openPopup();
  await expectState(p2, true, CATEGORIES);
});

test('열려 있는 다른 팝업에서 바꾼 값이 새 팝업에 반영된다', async () => {
  const a = await openPopup();
  const b = await openPopup();
  await box(a, '크리스마스').click();
  await expect(box(a, '크리스마스')).not.toBeChecked();
  await expectStored(a);
  const c = await openPopup();
  await expectState(c, true, ['커플 콘텐츠', '캐럴', '크리스마스 광고']);
  await b.close();
});

test('매니페스트에 storage 권한이 있다', async () => {
  const p = await openPopup();
  const perms = await p.evaluate(() => chrome.runtime.getManifest().permissions ?? []);
  expect(perms).toContain('storage');
});

test('설정을 바꾸지 않고 재시작하면 기본값이다', async () => {
  const p = await openPopup();
  await expectState(p, true, CATEGORIES);
  await restart();
  const p2 = await openPopup();
  await expectState(p2, true, CATEGORIES);
  await expect(p2.getByTestId('status-text')).toHaveText(STATUS);
});
