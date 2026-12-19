import { test, expect, chromium, type BrowserContext, type Page } from '@playwright/test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const EXTENSION_PATH = process.env.EXTENSION_PATH!;
const STATUS = '평범한 12월을 보호하고 있습니다.';
const CATEGORIES = ['크리스마스', '커플 콘텐츠', '캐럴', '크리스마스 광고'];
const AUTO = '자동 제거';
const MANUAL = '수동 제거';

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
  userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'xmas-mode-'));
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
const radio = (p: Page, name: string) => p.getByRole('radio', { name, exact: true });
const snapshot = (p: Page) =>
  p.evaluate(async () => JSON.stringify(await chrome.storage.local.get(null)));

async function expectMode(p: Page, mode: string) {
  for (const n of [AUTO, MANUAL]) {
    await expect(radio(p, n)).toHaveAttribute('aria-checked', String(n === mode));
  }
}

async function expectSettings(p: Page, on: boolean, checked: string[]) {
  await expect(toggle(p)).toHaveAttribute('aria-checked', String(on));
  await expect(p.getByTestId('status-text')).toHaveText(on ? STATUS : '');
  for (const n of CATEGORIES) {
    if (checked.includes(n)) await expect(box(p, n)).toBeChecked();
    else await expect(box(p, n)).not.toBeChecked();
  }
}

async function selectManualAndWait(p: Page) {
  const before = await snapshot(p);
  await radio(p, MANUAL).click();
  await expectMode(p, MANUAL);
  await expect.poll(() => snapshot(p)).not.toBe(before);
}

test('제거 모드 영역: 제목, 라디오 그룹, 라디오 2개 순서', async () => {
  const p = await openPopup();
  await expect(p.getByText('제거 모드', { exact: true }).first()).toBeVisible();
  const group = p.getByRole('radiogroup', { name: '제거 모드' });
  await expect(group).toBeVisible();
  const radios = group.getByRole('radio');
  await expect(radios).toHaveCount(2);
  await expect(radios.nth(0)).toHaveAccessibleName(AUTO);
  await expect(radios.nth(1)).toHaveAccessibleName(MANUAL);
});

test('기본값은 자동 제거', async () => {
  const p = await openPopup();
  await expectMode(p, AUTO);
  await expectSettings(p, true, CATEGORIES);
});

test('수동 제거 클릭 시 수동 제거만 선택된다', async () => {
  const p = await openPopup();
  await radio(p, MANUAL).click();
  await expectMode(p, MANUAL);
});

test('선택된 선택지를 다시 클릭해도 해제되지 않는다', async () => {
  const p = await openPopup();
  await radio(p, AUTO).click();
  await expectMode(p, AUTO);
  await radio(p, MANUAL).click();
  await radio(p, MANUAL).click();
  await expectMode(p, MANUAL);
});

test('모드를 바꿔도 토글·카테고리는 바뀌지 않는다(기본 상태)', async () => {
  const p = await openPopup();
  await radio(p, MANUAL).click();
  await expectMode(p, MANUAL);
  await expectSettings(p, true, CATEGORIES);
  await radio(p, AUTO).click();
  await expectMode(p, AUTO);
  await expectSettings(p, true, CATEGORIES);
});

test('모드를 바꿔도 토글 OFF·일부 해제 상태가 유지된다', async () => {
  const p = await openPopup();
  await toggle(p).click();
  await box(p, '캐럴').click();
  await expectSettings(p, false, ['크리스마스', '커플 콘텐츠', '크리스마스 광고']);
  await selectManualAndWait(p);
  await expectSettings(p, false, ['크리스마스', '커플 콘텐츠', '크리스마스 광고']);
  await p.close();
  const p2 = await openPopup();
  await expectSettings(p2, false, ['크리스마스', '커플 콘텐츠', '크리스마스 광고']);
  await expectMode(p2, MANUAL);
});

test('토글·카테고리를 바꿔도 모드는 바뀌지 않는다', async () => {
  const p = await openPopup();
  await selectManualAndWait(p);
  const before = await snapshot(p);
  await toggle(p).click();
  await box(p, '크리스마스').click();
  await expect.poll(() => snapshot(p)).not.toBe(before);
  await expectMode(p, MANUAL);
  await p.close();
  const p2 = await openPopup();
  await expectMode(p2, MANUAL);
  await expectSettings(p2, false, ['커플 콘텐츠', '캐럴', '크리스마스 광고']);
});

test('토글 OFF 에서도 모드를 선택할 수 있다', async () => {
  const p = await openPopup();
  await toggle(p).click();
  await expect(toggle(p)).toHaveAttribute('aria-checked', 'false');
  await selectManualAndWait(p);
  await expect(toggle(p)).toHaveAttribute('aria-checked', 'false');
});

test('모드 변경이 즉시 chrome.storage.local 에 기록된다', async () => {
  const p = await openPopup();
  await selectManualAndWait(p);
});

test('수동 제거가 팝업 재오픈 후 유지된다', async () => {
  const p = await openPopup();
  await selectManualAndWait(p);
  await p.close();
  const p2 = await openPopup();
  await expectMode(p2, MANUAL);
});

test('브라우저 재시작 후에도 수동 제거가 유지된다', async () => {
  const p = await openPopup();
  await selectManualAndWait(p);
  await restart();
  const p2 = await openPopup();
  await expectMode(p2, MANUAL);
  await expectSettings(p2, true, CATEGORIES);
});

test('수동→자동으로 되돌린 값이 재오픈 후 유지된다', async () => {
  const p = await openPopup();
  await selectManualAndWait(p);
  const before = await snapshot(p);
  await radio(p, AUTO).click();
  await expectMode(p, AUTO);
  await expect.poll(() => snapshot(p)).not.toBe(before);
  await p.close();
  const p2 = await openPopup();
  await expectMode(p2, AUTO);
});

test('열려 있는 다른 팝업에서 바꾼 모드가 새 팝업에 반영된다', async () => {
  const a = await openPopup();
  const b = await openPopup();
  await selectManualAndWait(a);
  const c = await openPopup();
  await expectMode(c, MANUAL);
  await b.close();
});

test('매니페스트 권한은 storage 뿐이다', async () => {
  const p = await openPopup();
  const perms = await p.evaluate(() => chrome.runtime.getManifest().permissions ?? []);
  expect(perms).toContain('storage');
  expect(perms).toHaveLength(1);
});

test('모드를 바꾸지 않고 재시작하면 자동 제거', async () => {
  const p = await openPopup();
  await expectMode(p, AUTO);
  await restart();
  const p2 = await openPopup();
  await expectMode(p2, AUTO);
});

test('모드 값 없이 토글·카테고리만 저장된 상태에서는 자동 제거', async () => {
  const p = await openPopup();
  await toggle(p).click();
  await box(p, '캐럴').click();
  await expectSettings(p, false, ['크리스마스', '커플 콘텐츠', '크리스마스 광고']);
  await expect.poll(() => snapshot(p)).not.toBe('{}');
  await p.close();
  const p2 = await openPopup();
  await expectMode(p2, AUTO);
  await expectSettings(p2, false, ['크리스마스', '커플 콘텐츠', '크리스마스 광고']);
});
