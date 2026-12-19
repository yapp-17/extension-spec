import { test, expect, chromium, type BrowserContext, type Page } from '@playwright/test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const EXTENSION_PATH = process.env.EXTENSION_PATH!;
const STATUS = '평범한 12월을 보호하고 있습니다.';
const CATEGORIES = ['크리스마스', '커플 콘텐츠', '캐럴', '크리스마스 광고'];

let context: BrowserContext;
let extId: string;

test.beforeEach(async () => {
  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'xmas-'));
  context = await chromium.launchPersistentContext(userDataDir, {
    channel: 'chromium',
    headless: false,
    args: [`--disable-extensions-except=${EXTENSION_PATH}`, `--load-extension=${EXTENSION_PATH}`],
  });
  let [sw] = context.serviceWorkers();
  if (!sw) sw = await context.waitForEvent('serviceworker');
  extId = new URL(sw.url()).host;
});

test.afterEach(async () => {
  await context.close();
});

async function openPopup(): Promise<Page> {
  const page = await context.newPage();
  await page.goto(`chrome-extension://${extId}/popup.html`);
  await expect(page.getByTestId('master-toggle')).toBeVisible();
  return page;
}

const toggle = (p: Page) => p.getByTestId('master-toggle');
const box = (p: Page, name: string) => p.getByRole('checkbox', { name, exact: true });

test('제목과 초기 상태', async () => {
  const p = await openPopup();
  await expect(p.getByRole('heading', { name: 'X-MAS OFF', exact: true })).toBeVisible();
  await expect(toggle(p)).toHaveAttribute('aria-checked', 'true');
  await expect(toggle(p)).toContainText('ON');
  await expect(p.getByTestId('status-text')).toHaveText(STATUS);
  await expect(p.getByText('차단하고 싶은 콘텐츠', { exact: true })).toBeVisible();
  await expect(p.getByRole('checkbox')).toHaveCount(4);
  for (const [i, name] of CATEGORIES.entries()) {
    await expect(p.getByRole('checkbox').nth(i)).toHaveAccessibleName(name);
    await expect(box(p, name)).toBeChecked();
  }
});

test('토글 OFF/ON 과 상태 문구', async () => {
  const p = await openPopup();
  await toggle(p).click();
  await expect(toggle(p)).toHaveAttribute('aria-checked', 'false');
  await expect(toggle(p)).toContainText('OFF');
  await expect(p.getByText(STATUS)).toHaveCount(0);
  await toggle(p).click();
  await expect(toggle(p)).toHaveAttribute('aria-checked', 'true');
  await expect(p.getByTestId('status-text')).toHaveText(STATUS);
});

test('체크박스는 개별로 바뀌고 토글에 영향 없다', async () => {
  const p = await openPopup();
  await box(p, '커플 콘텐츠').click();
  await expect(box(p, '커플 콘텐츠')).not.toBeChecked();
  for (const n of ['크리스마스', '캐럴', '크리스마스 광고']) await expect(box(p, n)).toBeChecked();
  await expect(toggle(p)).toHaveAttribute('aria-checked', 'true');
  await box(p, '커플 콘텐츠').click();
  await expect(box(p, '커플 콘텐츠')).toBeChecked();
});

test('토글 OFF 해도 체크 상태는 보존된다', async () => {
  const p = await openPopup();
  await box(p, '캐럴').click();
  await toggle(p).click();
  await expect(toggle(p)).toHaveAttribute('aria-checked', 'false');
  await expect(box(p, '캐럴')).not.toBeChecked();
  for (const n of ['크리스마스', '커플 콘텐츠', '크리스마스 광고']) await expect(box(p, n)).toBeChecked();
});

test('설정은 팝업을 다시 열어도 유지된다', async () => {
  const p = await openPopup();
  await toggle(p).click();
  await box(p, '캐럴').click();
  await expect(box(p, '캐럴')).not.toBeChecked();
  await p.close();

  const p2 = await openPopup();
  await expect(toggle(p2)).toHaveAttribute('aria-checked', 'false');
  await expect(p2.getByText(STATUS)).toHaveCount(0);
  await expect(box(p2, '캐럴')).not.toBeChecked();
  for (const n of ['크리스마스', '커플 콘텐츠', '크리스마스 광고']) await expect(box(p2, n)).toBeChecked();
});
