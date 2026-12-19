import { test, expect, chromium, type BrowserContext, type Page } from '@playwright/test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const EXTENSION_PATH = process.env.EXTENSION_PATH!;
const HOST = 'http://site.test';
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64',
);

let context: BrowserContext;
let extId: string;

test.beforeEach(async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'xmas-img-'));
  context = await chromium.launchPersistentContext(dir, {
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

const pages = new Map<string, string>();
async function serve(name: string, html: string) {
  pages.set(`/${name}.html`, html);
  await context.route(`${HOST}/**`, (route) => {
    const p = new URL(route.request().url()).pathname;
    const html = pages.get(p);
    if (html !== undefined) return route.fulfill({ contentType: 'text/html; charset=utf-8', body: html });
    return route.fulfill({ contentType: 'image/png', body: PNG });
  });
  return `${HOST}/${name}.html`;
}

async function setSettings(opts: { off?: boolean; uncheck?: string[] }) {
  const p = await context.newPage();
  await p.goto(`chrome-extension://${extId}/popup.html`);
  const toggle = p.getByTestId('master-toggle');
  await expect(toggle).toBeVisible();
  const snap = () => p.evaluate(async () => JSON.stringify(await chrome.storage.local.get(null)));
  const changed = async (before: string) => expect.poll(snap).not.toBe(before);
  if (opts.off) {
    const b = await snap();
    await toggle.click();
    await expect(toggle).toHaveAttribute('aria-checked', 'false');
    await changed(b);
  }
  for (const n of opts.uncheck ?? []) {
    const b = await snap();
    await p.getByRole('checkbox', { name: n, exact: true }).click();
    await expect(p.getByRole('checkbox', { name: n, exact: true })).not.toBeChecked();
    await changed(b);
  }
  await p.close();
}

async function setRemovalMode(value: string | null) {
  const p = await context.newPage();
  await p.goto(`chrome-extension://${extId}/popup.html`);
  await p.evaluate(
    (v) => (v === null ? chrome.storage.local.remove('removalMode') : chrome.storage.local.set({ removalMode: v })),
    value,
  );
  const stored = await p.evaluate(async () => (await chrome.storage.local.get('removalMode')).removalMode ?? null);
  expect(stored).toBe(value);
  await p.close();
}

const info = (page: Page, id: string) =>
  page.evaluate((i) => {
    const im = document.getElementById(i) as HTMLImageElement;
    return { src: im.src, cur: im.currentSrc, w: im.naturalWidth, complete: im.complete };
  }, id);

async function expectReplaced(page: Page, id: string) {
  await expect
    .poll(async () => {
      const r = await info(page, id);
      return r.cur.startsWith(`chrome-extension://${extId}/`) && r.w > 0;
    }, { message: `#${id} should be replaced` })
    .toBe(true);
}

async function settle(page: Page) {
  await page.waitForLoadState('load');
  await page.evaluate(
    () => new Promise<void>((r) => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(r, 0)))),
  );
}

async function expectUntouched(page: Page, id: string, original: string) {
  const r = await info(page, id);
  expect(r.src).toBe(`${HOST}${original}`);
  expect(r.cur.startsWith('chrome-extension://')).toBe(false);
}

test('alt 키워드 이미지가 확장 번들 이미지로 대체되고 로드된다', async () => {
  const url = await serve('a', `<img id="a" src="/img/p1.png" alt="크리스마스 트리">`);
  const page = await context.newPage();
  await page.goto(url);
  await expectReplaced(page, 'a');
});

test('title, 파일명, srcset 신호로도 대체된다', async () => {
  const url = await serve(
    'b',
    `<img id="t" src="/img/p2.png" title="Merry Christmas">
     <img id="f" src="/img/xmas_tree.png">
     <img id="s" src="/img/plain.png" srcset="/img/santa-claus.png 2x">`,
  );
  const page = await context.newPage();
  await page.goto(url);
  for (const id of ['t', 'f', 's']) await expectReplaced(page, id);
});

test('picture source, 감싸는 링크, figcaption 신호로 대체된다', async () => {
  const url = await serve(
    'c',
    `<picture><source srcset="/img/rudolph.webp"><img id="pic" src="/img/p3.png"></picture>
     <a href="/shop/christmas-sale"><img id="lnk" src="/img/p4.png"></a>
     <a href="/x">징글벨 모음<img id="lnk2" src="/img/p6.png"></a>
     <figure><img id="fig" src="/img/p5.png"><figcaption>연말 특가 안내</figcaption></figure>`,
  );
  const page = await context.newPage();
  await page.goto(url);
  for (const id of ['pic', 'lnk', 'lnk2', 'fig']) await expectReplaced(page, id);
});

test('카테고리별 대표 키워드와 대소문자 무시', async () => {
  const url = await serve(
    'd',
    `<img id="couple" src="/img/q1.png" alt="커플 여행">
     <img id="carol" src="/img/q2.png" alt="징글벨 합창">
     <img id="ad" src="/img/q3.png" alt="연말 특가">
     <img id="emo" src="/img/q4.png" alt="🎄">
     <img id="up" src="/img/q5.png" alt="XMAS Party">
     <img id="cd" src="/img/q6.png" alt="크리스마스 데이트">
     <img id="solo" src="/img/q7.png" alt="솔로탈출 파티">`,
  );
  const page = await context.newPage();
  await page.goto(url);
  for (const id of ['couple', 'carol', 'ad', 'emo', 'up', 'cd', 'solo']) await expectReplaced(page, id);
});

test('키워드 없는 이미지와 영문 오탐 케이스는 그대로다', async () => {
  const url = await serve(
    'e',
    `<img id="ctl" src="/img/c0.png" alt="크리스마스">
     <img id="cat" src="/img/n1.png" alt="고양이">
     <img id="bank" src="/img/n2.png" alt="Santander bank">
     <img id="a2" src="/img/n3.png" alt="a couple of apples">`,
  );
  const page = await context.newPage();
  await page.goto(url);
  await expectReplaced(page, 'ctl');
  await settle(page);
  await expectUntouched(page, 'cat', '/img/n1.png');
  await expectUntouched(page, 'bank', '/img/n2.png');
  await expectUntouched(page, 'a2', '/img/n3.png');
});

test('토글 OFF 이면 건드리지 않고, 다시 ON 이면 대체된다', async () => {
  const url = await serve('f', `<img id="x" src="/img/o1.png" alt="크리스마스 트리">`);
  await setSettings({ off: true });
  const page = await context.newPage();
  await page.goto(url);
  await settle(page);
  await expectUntouched(page, 'x', '/img/o1.png');
  await page.close();

  await setSettings({}); // 팝업 열기만 — 아래에서 토글을 다시 ON 으로
  const pop = await context.newPage();
  await pop.goto(`chrome-extension://${extId}/popup.html`);
  const toggle = pop.getByTestId('master-toggle');
  const before = await pop.evaluate(async () => JSON.stringify(await chrome.storage.local.get(null)));
  await toggle.click();
  await expect(toggle).toHaveAttribute('aria-checked', 'true');
  await expect.poll(() => pop.evaluate(async () => JSON.stringify(await chrome.storage.local.get(null)))).not.toBe(before);
  await pop.close();

  const page2 = await context.newPage();
  await page2.goto(url);
  await expectReplaced(page2, 'x');
});

test('카테고리 해제 시 해당 카테고리만 그대로, 체크된 카테고리는 대체', async () => {
  const url = await serve(
    'g',
    `<img id="xmas" src="/img/g1.png" alt="크리스마스 트리">
     <img id="carol" src="/img/g2.png" alt="징글벨">
     <img id="both" src="/img/g3.png" alt="크리스마스 세일">`,
  );
  await setSettings({ uncheck: ['크리스마스'] });
  const page = await context.newPage();
  await page.goto(url);
  await expectReplaced(page, 'carol');
  await expectReplaced(page, 'both'); // 크리스마스 광고는 체크 상태
  await settle(page);
  await expectUntouched(page, 'xmas', '/img/g1.png');
});

test('로드 후 동적으로 추가된 이미지도 판별한다', async () => {
  const url = await serve('h', `<div id="root"></div>`);
  const page = await context.newPage();
  await page.goto(url);
  await settle(page);
  await page.evaluate(() => {
    const root = document.getElementById('root')!;
    for (const [id, alt] of [['dyn1', 'Christmas'], ['dyn2', '풍경']]) {
      const im = document.createElement('img');
      im.id = id;
      im.alt = alt;
      im.src = `/img/${id}.png`;
      root.appendChild(im);
    }
  });
  await expectReplaced(page, 'dyn1');
  await settle(page);
  await expectUntouched(page, 'dyn2', '/img/dyn2.png');
});

test('iframe 내부 이미지는 건드리지 않는다', async () => {
  await serve('inner', `<img id="in" src="/img/in.png" alt="크리스마스 트리">`);
  const url = await serve('i', `<img id="ctl" src="/img/i0.png" alt="크리스마스"><iframe id="fr" src="/inner.html"></iframe>`);
  const page = await context.newPage();
  await page.goto(url);
  await expectReplaced(page, 'ctl');
  const frame = page.frameLocator('#fr');
  await expect(frame.locator('#in')).toBeAttached();
  await settle(page);
  const r = await frame.locator('#in').evaluate((el: HTMLImageElement) => ({ src: el.src, cur: el.currentSrc }));
  expect(r.src).toBe(`${HOST}/img/in.png`);
  expect(r.cur.startsWith('chrome-extension://')).toBe(false);
});

test('CSS background-image 는 건드리지 않는다', async () => {
  const url = await serve(
    'j',
    `<img id="ctl" src="/img/j0.png" alt="크리스마스">
     <div id="bg" aria-label="크리스마스 트리" style="width:50px;height:50px;background-image:url(/img/xmas_bg.png)"></div>`,
  );
  const page = await context.newPage();
  await page.goto(url);
  await expectReplaced(page, 'ctl');
  await settle(page);
  const bg = await page.evaluate(() => getComputedStyle(document.getElementById('bg')!).backgroundImage);
  expect(bg).toContain('/img/xmas_bg.png');
  expect(bg).not.toContain('chrome-extension://');
});

test('매니페스트: all_urls 메인 프레임 콘텐츠 스크립트와 web_accessible_resources', async () => {
  const page = await context.newPage();
  await page.goto(`chrome-extension://${extId}/popup.html`);
  const m = await page.evaluate(() => chrome.runtime.getManifest());
  const cs = m.content_scripts ?? [];
  expect(cs.some((c) => (c.matches ?? []).includes('<all_urls>'))).toBe(true);
  expect(cs.every((c) => c.all_frames !== true)).toBe(true);
  expect((m.web_accessible_resources ?? []).length).toBeGreaterThan(0);
});

const addDynamic = (page: Page, id: string, alt: string) =>
  page.evaluate(
    ([i, a]) => {
      const im = document.createElement('img');
      im.id = i;
      im.alt = a;
      im.src = `/img/${i}.png`;
      document.getElementById('root')!.appendChild(im);
    },
    [id, alt],
  );

test('수동 제거 모드에서는 원본 유지, 자동으로 바꾸면 대체된다', async () => {
  const url = await serve('k', `<img id="x" src="/img/k1.png" alt="크리스마스 트리">`);
  await setRemovalMode('manual');
  const page = await context.newPage();
  await page.goto(url);
  await settle(page);
  await expectUntouched(page, 'x', '/img/k1.png');
  await page.close();

  await setRemovalMode('auto');
  const page2 = await context.newPage();
  await page2.goto(url);
  await expectReplaced(page2, 'x');
});

test('수동 제거 모드에서 동적으로 추가된 이미지도 그대로다', async () => {
  const url = await serve('l', `<div id="root"></div>`);
  await setRemovalMode('manual');
  const page = await context.newPage();
  await page.goto(url);
  await settle(page);
  await addDynamic(page, 'dynm', 'Christmas');
  await settle(page);
  await expectUntouched(page, 'dynm', '/img/dynm.png');
  await page.close();

  await setRemovalMode('auto');
  const page2 = await context.newPage();
  await page2.goto(url);
  await settle(page2);
  await addDynamic(page2, 'dynm', 'Christmas');
  await expectReplaced(page2, 'dynm');
});

test('removalMode 가 없거나 알 수 없는 값이면 자동 제거로 동작한다', async () => {
  const url = await serve('m', `<img id="x" src="/img/m1.png" alt="크리스마스 트리">`);
  await setRemovalMode('foo');
  const page = await context.newPage();
  await page.goto(url);
  await expectReplaced(page, 'x');
  await page.close();

  await setRemovalMode(null);
  const page2 = await context.newPage();
  await page2.goto(url);
  await expectReplaced(page2, 'x');
});

test('한글 오탐 키워드는 바뀌지 않고 데이트 코스·솔로 탈출은 대체된다', async () => {
  const url = await serve(
    'n',
    `<img id="ctl" src="/img/r0.png" alt="데이트 코스">
     <img id="solo" src="/img/r1.png" alt="솔로 탈출">
     <img id="up" src="/img/r2.png" alt="업데이트 안내">
     <img id="trg" src="/img/r3.png" alt="트리거 설정">
     <img id="dt" src="/img/r4.png" alt="데이트">`,
  );
  const page = await context.newPage();
  await page.goto(url);
  await expectReplaced(page, 'ctl');
  await expectReplaced(page, 'solo');
  await settle(page);
  await expectUntouched(page, 'up', '/img/r2.png');
  await expectUntouched(page, 'trg', '/img/r3.png');
  await expectUntouched(page, 'dt', '/img/r4.png');
});
