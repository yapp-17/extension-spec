import { test, expect, chromium, type BrowserContext, type Page } from '@playwright/test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const EXTENSION_PATH = process.env.EXTENSION_PATH!;

const REPLACEMENT = '차단된 콘텐츠입니다';

const KEYWORDS: Record<string, string[]> = {
  '크리스마스': ['크리스마스', '메리크리스마스', '성탄', '크리스마스이브', '산타', '루돌프', 'christmas', 'xmas', 'merry christmas', 'christmas tree', 'santa', 'rudolph', '🎄', '🎅'],
  '커플 콘텐츠': ['커플', '연인', '남자친구', '여자친구', '남친', '여친', 'couple', '솔로 탈출', '솔로탈출', '데이트 코스', '크리스마스 데이트'],
  '캐럴': ['캐럴', '캐롤', '징글벨', 'carol', 'jingle bells'],
  '크리스마스 광고': ['크리스마스 세일', '크리스마스 특가', '연말 특가', '홀리데이 세일', 'christmas sale', 'xmas sale', 'holiday sale'],
};
const ALL_KEYWORDS = Object.values(KEYWORDS).flat();

let context: BrowserContext;
let extId: string;
let userDataDir: string;

test.beforeEach(async () => {
  userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'xmas3-'));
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
  await context.close().catch(() => {});
});

async function configure(opts: { on?: boolean; unchecked?: string[]; removalMode?: unknown }) {
  const p = await context.newPage();
  await p.goto(`chrome-extension://${extId}/popup.html`);
  const toggle = p.getByTestId('master-toggle');
  await expect(toggle).toBeVisible();
  if (opts.on === false) {
    await toggle.click();
    await expect(toggle).toHaveAttribute('aria-checked', 'false');
  }
  for (const n of opts.unchecked ?? []) {
    const cb = p.getByRole('checkbox', { name: n, exact: true });
    await cb.uncheck();
    await expect(cb).not.toBeChecked();
  }
  // 저장이 기록될 때까지 기다린다(키 구조는 구현 비공개).
  if (opts.on === false || (opts.unchecked ?? []).length > 0) {
    await expect
      .poll(() => p.evaluate(async () => Object.keys(await chrome.storage.local.get(null)).length))
      .toBeGreaterThan(0);
  }
  if ('removalMode' in opts) {
    // 제거 모드 저장 계약: chrome.storage.local 의 removalMode 에 직접 기록한다.
    await p.evaluate((v) => chrome.storage.local.set({ removalMode: v }), opts.removalMode);
  }
  await p.close();
}

async function open(url: string, body: string): Promise<Page> {
  const page = await context.newPage();
  await page.route(url, (r) =>
    r.fulfill({ contentType: 'text/html; charset=utf-8', body: `<!doctype html><html><body>${body}</body></html>` }),
  );
  await page.goto(url);
  return page;
}

async function settle(page: Page) {
  await page.waitForLoadState('load');
  await page.evaluate(
    () => new Promise<void>((r) => requestAnimationFrame(() => requestAnimationFrame(() => r()))),
  );
}

const text = (page: Page, sel: string) => page.locator(sel).first().innerText();

async function expectReplaced(page: Page, sel: string) {
  await expect.poll(async () => (await text(page, sel)).trim()).toBe(REPLACEMENT);
}

test('AC-1,9: 기본 설정에서 키워드 문단이 대체되고 요소는 남는다', async () => {
  const page = await open('http://shop.example.test/a', '<p id="t">올해 크리스마스 준비하세요</p><p id="k">평범한 문장</p>');
  await expectReplaced(page, '#t');
  await expect(page.locator('#t')).toHaveCount(1);
  expect(await text(page, '#k')).toBe('평범한 문장');
});

test('AC-24: 한글 키워드는 조사가 붙어도 대체', async () => {
  const page = await open('http://josa.example.test/', '<p id="a">크리스마스를 기다린다</p><p id="b">커플이 늘었다</p>');
  await expectReplaced(page, '#a');
  await expectReplaced(page, '#b');
});

test('AC-2,23: 최소 보장 키워드 전부 대체', async () => {
  const items = ALL_KEYWORDS.map((k, i) => `<p id="k${i}">앞 ${k} 뒤</p>`).join('');
  const page = await open('http://kw.example.test/', items);
  for (let i = 0; i < ALL_KEYWORDS.length; i++) await expectReplaced(page, `#k${i}`);
});

test('AC-3: 대소문자 무시', async () => {
  const page = await open(
    'http://case.example.test/',
    '<p id="a">CHRISTMAS party</p><p id="b">Xmas tree</p><p id="c">Jingle Bells</p>',
  );
  for (const id of ['#a', '#b', '#c']) await expectReplaced(page, id);
});

test('AC-4: 키워드 없는 텍스트는 그대로', async () => {
  const page = await open('http://plain.example.test/', '<p id="a">오늘 날씨</p><p id="b">크리스마스</p>');
  await expectReplaced(page, '#b');
  expect(await text(page, '#a')).toBe('오늘 날씨');
});

test('AC-5: https 및 다른 호스트에서도 동작', async () => {
  const page = await open('https://secure.example.org/x', '<p id="t">산타 할아버지</p>');
  await expectReplaced(page, '#t');
});

test('AC-6: li/h1/a/button/div 단위 대체', async () => {
  const page = await open(
    'http://units.example.test/',
    '<ul><li id="li">크리스마스 li</li></ul><h1 id="h">xmas 제목</h1><a id="a" href="#">크리스마스 링크</a><button id="b">크리스마스 버튼</button><div id="d">크리스마스 div</div>',
  );
  for (const id of ['#li', '#h', '#a', '#b', '#d']) await expectReplaced(page, id);
});

test('AC-7,8: 인라인 안의 키워드는 감싼 블록 전체를 대체, 밖은 유지', async () => {
  const page = await open(
    'http://inline.example.test/',
    '<div id="wrap"><p id="t">앞 문장 <span>크리스마스</span> 뒷 문장</p><p id="sib">형제 문장</p></div>',
  );
  await expectReplaced(page, '#t');
  const t = await text(page, '#t');
  expect(t).not.toContain('앞 문장');
  expect(t).not.toContain('뒷 문장');
  expect(await text(page, '#sib')).toBe('형제 문장');
});

test('AC-10: 토글 OFF면 아무것도 바꾸지 않는다', async () => {
  await configure({ on: false });
  const page = await open('http://off.example.test/', '<p id="t">크리스마스 세일</p>');
  await settle(page);
  expect(await text(page, '#t')).toBe('크리스마스 세일');
});

test('AC-11: 카테고리 해제 시 그 카테고리만 유지, 다른 카테고리는 대체', async () => {
  await configure({ unchecked: ['캐럴'] });
  const page = await open('http://cat.example.test/', '<p id="carol">징글벨 노래</p><p id="xmas">산타 소식</p>');
  await expectReplaced(page, '#xmas');
  expect(await text(page, '#carol')).toBe('징글벨 노래');
});

test('AC-12: 겹치는 카테고리는 하나라도 체크되면 대체, 모두 해제되면 유지', async () => {
  await configure({ unchecked: ['크리스마스'] });
  let page = await open('http://ov1.example.test/', '<p id="t">크리스마스 세일 안내</p>');
  await expectReplaced(page, '#t'); // 크리스마스 광고가 체크됨
  await page.close();
  await configure({ unchecked: ['크리스마스 광고'] });
  page = await open('http://ov2.example.test/', '<p id="t">크리스마스 세일 안내</p><p id="c">커플 여행</p>');
  await expectReplaced(page, '#c'); // 스크립트 동작 확인용(커플 체크)
  expect(await text(page, '#t')).toBe('크리스마스 세일 안내');
});

test('AC-13: 설정 변경 후 새로 연 페이지에 적용', async () => {
  const before = await open('http://s1.example.test/', '<p id="t">커플 데이트</p>');
  await expectReplaced(before, '#t');
  await before.close();
  await configure({ unchecked: ['커플 콘텐츠'] });
  const after = await open('http://s2.example.test/', '<p id="t">커플 데이트</p>');
  await settle(after);
  expect(await text(after, '#t')).toBe('커플 데이트');
});

test('AC-14: 로드 후 추가된 텍스트도 대체', async () => {
  const page = await open('http://dyn.example.test/', '<div id="root"></div>');
  await settle(page);
  await page.evaluate(() => {
    const p = document.createElement('p');
    p.id = 'late';
    p.textContent = '나중에 추가된 christmas 문장';
    document.getElementById('root')!.appendChild(p);
  });
  await expectReplaced(page, '#late');
});

test('AC-15: 입력·스크립트·스타일 영역은 유지', async () => {
  const page = await open(
    'http://safe.example.test/',
    '<p id="ctl">산타</p><textarea id="ta">크리스마스</textarea><input id="in" value="크리스마스"><div id="ce" contenteditable="true">크리스마스</div><style id="st">.x::after{content:"크리스마스"}</style>',
  );
  await expectReplaced(page, '#ctl');
  expect(await page.locator('#ta').inputValue()).toBe('크리스마스');
  expect(await page.locator('#in').inputValue()).toBe('크리스마스');
  expect(await text(page, '#ce')).toBe('크리스마스');
  expect(await page.locator('#st').evaluate((e) => e.textContent)).toContain('크리스마스');
});

test('AC-16: 권한은 storage 외에 추가되지 않고 <all_urls> 에 매칭된다', async () => {
  const p = await context.newPage();
  await p.goto(`chrome-extension://${extId}/popup.html`);
  const perms = await p.evaluate(() => chrome.runtime.getManifest().permissions ?? []);
  expect(perms).toEqual(['storage']);
  const scripts = await p.evaluate(() => chrome.runtime.getManifest().content_scripts ?? []);
  expect(scripts.some((s) => (s.matches ?? []).includes('<all_urls>'))).toBe(true);
});

test('AC-17: removalMode=manual 이면 텍스트를 바꾸지 않는다', async () => {
  await configure({ removalMode: 'manual' });
  const page = await open('http://manual.example.test/', '<p id="t">크리스마스 세일 산타</p>');
  await settle(page);
  expect(await text(page, '#t')).toBe('크리스마스 세일 산타');
});

test('AC-18: removalMode 가 없거나 auto/알 수 없는 값이면 자동 제거', async () => {
  // 값 없음(최초 상태)
  let page = await open('http://mode0.example.test/', '<p id="t">크리스마스</p>');
  await expectReplaced(page, '#t');
  await page.close();
  for (const [i, v] of (['auto', 'unknown'] as const).entries()) {
    await configure({ removalMode: v });
    page = await open(`http://mode${i + 1}.example.test/`, '<p id="t">크리스마스</p>');
    await expectReplaced(page, '#t');
    await page.close();
  }
});

test('AC-19: removalMode=auto 여도 토글 OFF 이면 바뀌지 않는다', async () => {
  await configure({ on: false, removalMode: 'auto' });
  const page = await open('http://autooff.example.test/', '<p id="t">크리스마스</p>');
  await settle(page);
  expect(await text(page, '#t')).toBe('크리스마스');
});

test('AC-20: 영문 단어 경계', async () => {
  const page = await open(
    'http://wb.example.test/',
    '<p id="ctl">xmas_tree</p><p id="a">Santander bank</p><p id="b">scarol</p><p id="c">Merry-Christmas</p><p id="d">jingle_bells</p>',
  );
  await expectReplaced(page, '#ctl');
  await expectReplaced(page, '#c');
  await expectReplaced(page, '#d');
  expect(await text(page, '#a')).toBe('Santander bank');
  expect(await text(page, '#b')).toBe('scarol');
});

test('AC-21: a couple of 는 제외, 단독 couple 은 대체', async () => {
  const page = await open(
    'http://cp.example.test/',
    '<p id="ctl">couple</p><p id="a">a couple of apples</p><p id="b">A Couple Of days</p>',
  );
  await expectReplaced(page, '#ctl');
  expect(await text(page, '#a')).toBe('a couple of apples');
  expect(await text(page, '#b')).toBe('A Couple Of days');
});

test('AC-22: 삭제된 트리·데이트와 한글 오탐 단어는 대체하지 않는다', async () => {
  const words = ['트리', '데이트', '업데이트', '트리거', '스트리밍', '엔트리', '스트리트'];
  const items = words.map((w, i) => `<p id="n${i}">${w} 안내</p>`).join('');
  const page = await open('http://fp.example.test/', `<p id="ctl">산타</p>${items}`);
  await expectReplaced(page, '#ctl');
  for (let i = 0; i < words.length; i++) expect(await text(page, `#n${i}`)).toBe(`${words[i]} 안내`);
});
