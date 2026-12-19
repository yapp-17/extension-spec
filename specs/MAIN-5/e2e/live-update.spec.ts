import { test, expect, chromium, type BrowserContext, type Page } from '@playwright/test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const EXTENSION_PATH = process.env.EXTENSION_PATH!;

const ALL_KEYWORDS = [
  '크리스마스', '성탄', '산타', 'christmas', 'xmas', 'santa',
  '커플', '솔로 탈출', '데이트 코스', '연인', 'couple',
  '캐럴', 'carol', '징글벨', 'jingle bells',
  '크리스마스 세일', '크리스마스 특가', '연말 특가', 'christmas sale',
];

let context: BrowserContext;
let extId: string;
let userDataDir: string;
let popup: Page;

test.beforeEach(async () => {
  userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'xmas5-'));
  context = await chromium.launchPersistentContext(userDataDir, {
    channel: 'chromium',
    headless: false,
    args: [`--disable-extensions-except=${EXTENSION_PATH}`, `--load-extension=${EXTENSION_PATH}`],
  });
  let [sw] = context.serviceWorkers();
  if (!sw) sw = await context.waitForEvent('serviceworker');
  extId = new URL(sw.url()).host;
  popup = await context.newPage();
  await popup.goto(`chrome-extension://${extId}/popup.html`);
  await expect(popup.getByTestId('master-toggle')).toBeVisible();
});

test.afterEach(async () => {
  await context.close().catch(() => {});
});

async function setToggle(on: boolean) {
  const toggle = popup.getByTestId('master-toggle');
  const want = on ? 'true' : 'false';
  if ((await toggle.getAttribute('aria-checked')) !== want) await toggle.click();
  await expect(toggle).toHaveAttribute('aria-checked', want);
}

async function setCategory(name: string, checked: boolean) {
  const cb = popup.getByRole('checkbox', { name, exact: true });
  if (checked) await cb.check();
  else await cb.uncheck();
  if (checked) await expect(cb).toBeChecked();
  else await expect(cb).not.toBeChecked();
}

async function open(url: string, body: string): Promise<Page> {
  const page = await context.newPage();
  await page.route(url, (r) =>
    r.fulfill({ contentType: 'text/html; charset=utf-8', body: `<!doctype html><html><body>${body}</body></html>` }),
  );
  await page.goto(url);
  await page.evaluate(() => {
    (window as any).__marker = 'same-document';
  });
  return page;
}

const text = (page: Page, sel: string) => page.locator(sel).first().innerText();
const html = (page: Page, sel: string) => page.locator(sel).first().innerHTML();

function containsKeyword(s: string) {
  const l = s.toLowerCase();
  return ALL_KEYWORDS.some((k) => l.includes(k.toLowerCase()));
}

async function expectReplaced(page: Page, sel: string) {
  await expect
    .poll(async () => {
      const t = (await text(page, sel)).trim();
      return t.length > 0 && !containsKeyword(t);
    })
    .toBe(true);
}

async function expectOriginal(page: Page, sel: string, original: string) {
  await expect.poll(() => html(page, sel)).toBe(original);
}

const marker = (page: Page) => page.evaluate(() => (window as any).__marker);

test('AC-1,2,10: 토글 OFF 시 복원, 다시 ON 시 재대체, 문서는 재로드되지 않는다', async () => {
  const page = await open('http://live.example.test/', '<p id="t">올해 크리스마스 준비</p><p id="k">평범한 문장</p>');
  await expectReplaced(page, '#t');
  await setToggle(false);
  await expectOriginal(page, '#t', '올해 크리스마스 준비');
  expect(await marker(page)).toBe('same-document');
  await setToggle(true);
  await expectReplaced(page, '#t');
  expect(await marker(page)).toBe('same-document');
  expect(await text(page, '#k')).toBe('평범한 문장');
});

test('AC-3: OFF 로 연 페이지에서 ON 으로 바꾸면 대체된다', async () => {
  await setToggle(false);
  const page = await open('http://off-first.example.test/', '<p id="t">산타 할아버지</p>');
  expect(await text(page, '#t')).toBe('산타 할아버지');
  await setToggle(true);
  await expectReplaced(page, '#t');
  expect(await marker(page)).toBe('same-document');
});

test('AC-4,5,8: 카테고리 해제 시 그 카테고리만 복원, 재체크 시 재대체', async () => {
  const page = await open(
    'http://cat.example.test/',
    '<p id="carol">징글벨 노래</p><p id="xmas">산타 소식</p><p id="plain">오늘 날씨</p>',
  );
  await expectReplaced(page, '#carol');
  await expectReplaced(page, '#xmas');
  await setCategory('캐럴', false);
  await expectOriginal(page, '#carol', '징글벨 노래');
  await expectReplaced(page, '#xmas');
  expect(await text(page, '#plain')).toBe('오늘 날씨');
  await setCategory('캐럴', true);
  await expectReplaced(page, '#carol');
  await expectReplaced(page, '#xmas');
  expect(await text(page, '#plain')).toBe('오늘 날씨');
});

test('AC-6: 여러 카테고리 해당 콘텐츠는 모두 해제돼야 복원된다', async () => {
  // 같은 페이지에 해제 반영 여부를 알려 주는 기준 요소(캐럴 전용)를 둔다.
  const page = await open(
    'http://multi.example.test/',
    '<p id="t">크리스마스 세일 안내</p><p id="probe">징글벨</p>',
  );
  await expectReplaced(page, '#t');
  await expectReplaced(page, '#probe');
  await setCategory('크리스마스', false);
  await setCategory('캐럴', false);
  // 캐럴 해제가 반영됐다면 크리스마스 해제도 이미 반영된 것이다(순서대로 저장).
  await expectOriginal(page, '#probe', '징글벨');
  await expectReplaced(page, '#t');
  await setCategory('크리스마스 광고', false);
  await expectOriginal(page, '#t', '크리스마스 세일 안내');
});

test('AC-7: 복원은 인라인 구조까지 원문과 같고 같은 DOM 요소다', async () => {
  const original = '앞 문장 <span class="x">크리스마스</span> 뒷 <b>문장</b>';
  const page = await open('http://fidelity.example.test/', `<p id="t">${original}</p>`);
  await page.evaluate(() => {
    (document.getElementById('t') as any).__tag = 'orig';
  });
  await expectReplaced(page, '#t');
  await setToggle(false);
  await expectOriginal(page, '#t', original);
  expect(await page.evaluate(() => (document.getElementById('t') as any).__tag)).toBe('orig');
  await setToggle(true);
  await expectReplaced(page, '#t');
  expect(await page.evaluate(() => (document.getElementById('t') as any).__tag)).toBe('orig');
  await setToggle(false);
  await expectOriginal(page, '#t', original);
});

test('AC-9: 열려 있는 여러 페이지(백그라운드 포함)가 모두 반영된다', async () => {
  const a = await open('http://multi-a.example.test/', '<p id="t">크리스마스 A</p>');
  const b = await open('https://multi-b.example.org/', '<p id="t">xmas B</p>');
  await expectReplaced(a, '#t');
  await expectReplaced(b, '#t');
  await setToggle(false);
  await expectOriginal(a, '#t', '크리스마스 A');
  await expectOriginal(b, '#t', 'xmas B');
  await setToggle(true);
  await expectReplaced(a, '#t');
  await expectReplaced(b, '#t');
});

test('AC-11: 상태별 동적 추가 콘텐츠', async () => {
  const page = await open('http://dyn.example.test/', '<div id="root"></div><p id="probe">크리스마스 기준</p>');
  await expectReplaced(page, '#probe');
  await setToggle(false);
  await expectOriginal(page, '#probe', '크리스마스 기준');
  await page.evaluate(() => {
    const p = document.createElement('p');
    p.id = 'off-added';
    p.textContent = '크리스마스 소식';
    document.getElementById('root')!.appendChild(p);
  });
  await setToggle(true);
  await expectReplaced(page, '#off-added');
  await page.evaluate(() => {
    const p = document.createElement('p');
    p.id = 'on-added';
    p.textContent = '캐럴 모음';
    document.getElementById('root')!.appendChild(p);
  });
  await expectReplaced(page, '#on-added');
  await setToggle(false);
  await expectOriginal(page, '#on-added', '캐럴 모음');
  await expectOriginal(page, '#off-added', '크리스마스 소식');
});

test('AC-12: 연속 변경 후 마지막 설정과 일치', async () => {
  const page = await open('http://rapid.example.test/', '<p id="t">크리스마스 소식</p>');
  await expectReplaced(page, '#t');
  await setToggle(false);
  await setToggle(true);
  await setToggle(false);
  await setToggle(true);
  await expectReplaced(page, '#t');
  await setToggle(false);
  await setToggle(true);
  await setToggle(false);
  await expectOriginal(page, '#t', '크리스마스 소식');
});

test('AC-13: 설정을 바꿔도 제외 대상은 바뀌지 않는다', async () => {
  const page = await open(
    'http://excl.example.test/',
    '<textarea id="ta">크리스마스</textarea><input id="in" value="크리스마스"><div id="ce" contenteditable="true">크리스마스</div><p id="t">크리스마스</p>',
  );
  await expectReplaced(page, '#t');
  await setToggle(false);
  await expectOriginal(page, '#t', '크리스마스');
  await setToggle(true);
  await expectReplaced(page, '#t');
  expect(await page.locator('#ta').inputValue()).toBe('크리스마스');
  expect(await page.locator('#in').inputValue()).toBe('크리스마스');
  expect(await text(page, '#ce')).toBe('크리스마스');
});

test('AC-14: 매니페스트 권한은 storage 뿐', async () => {
  const manifest = JSON.parse(
    await popup.evaluate(async () => JSON.stringify(chrome.runtime.getManifest())),
  );
  expect(manifest.permissions ?? []).toEqual(['storage']);
});
