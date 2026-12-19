import { test, expect, chromium, type BrowserContext, type Page } from '@playwright/test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const EXTENSION_PATH = process.env.EXTENSION_PATH!;
const MARK = '[data-xmas-keyword]';
const REPLACEMENT = '차단된 콘텐츠입니다';

let context: BrowserContext;
let extId: string;
let userDataDir: string;
let popup: Page;

test.beforeEach(async () => {
  userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'xmas7-'));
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

async function setMode(mode: '자동 제거' | '수동 제거') {
  const radio = popup.getByRole('radio', { name: mode, exact: true });
  await radio.click();
  await expect(radio).toHaveAttribute('aria-checked', 'true');
}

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

async function open(url: string, body: string, opts: { reducedMotion?: boolean } = {}): Promise<Page> {
  const page = await context.newPage();
  if (opts.reducedMotion) await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.route(url, (r) =>
    r.fulfill({ contentType: 'text/html; charset=utf-8', body: `<!doctype html><html><body>${body}</body></html>` }),
  );
  await page.goto(url);
  await page.evaluate(() => {
    (window as any).__marker = 'same-document';
  });
  return page;
}

const marks = (page: Page, scope = 'body') =>
  page.locator(`${scope} ${MARK}`).evaluateAll((els) => els.map((e) => e.textContent));
const html = (page: Page, sel: string) => page.locator(sel).first().innerHTML();
const text = (page: Page, sel: string) => page.locator(sel).first().evaluate((e) => e.textContent);

async function expectMarks(page: Page, scope: string, expected: string[]) {
  await expect.poll(() => marks(page, scope)).toEqual(expected);
}

test.describe('수동 제거 모드', () => {
  test.beforeEach(async () => {
    await setMode('수동 제거');
  });

  test('AC-1,4: 키워드 부분만 표시, 텍스트는 그대로', async () => {
    const page = await open('http://m7-a.example.test/', '<p id="t">오늘 크리스마스 데이트 코스 추천</p><p id="n">평범한 문장</p>');
    await expectMarks(page, '#t', ['크리스마스', '데이트 코스']);
    expect(await marks(page, '#n')).toEqual([]);
    expect(await text(page, '#t')).toBe('오늘 크리스마스 데이트 코스 추천');
    expect(await text(page, '#t')).not.toContain(REPLACEMENT);
  });

  test('AC-2: 빨간색·깜빡임·초당 3회 이하·레이아웃 불변', async () => {
    const page = await open('http://m7-b.example.test/', '<p id="t">산타 할아버지</p>');
    await expectMarks(page, '#t', ['산타']);
    const s = await page.locator(`#t ${MARK}`).first().evaluate((el) => {
      const cs = getComputedStyle(el);
      return {
        color: cs.color,
        names: cs.animationName,
        counts: cs.animationIterationCount,
        durations: cs.animationDuration,
        display: cs.display,
        box: [
          cs.paddingLeft, cs.paddingRight, cs.paddingTop, cs.paddingBottom,
          cs.marginLeft, cs.marginRight, cs.borderLeftWidth, cs.borderRightWidth,
        ],
      };
    });
    const [r, g, b] = s.color.match(/\d+(\.\d+)?/g)!.map(Number);
    expect(r).toBeGreaterThanOrEqual(200);
    expect(g).toBeLessThanOrEqual(80);
    expect(b).toBeLessThanOrEqual(80);
    expect(s.names.split(',').map((x) => x.trim())).not.toContain('none');
    expect(s.counts.split(',').every((x) => x.trim() === 'infinite')).toBe(true);
    for (const d of s.durations.split(',')) {
      const t = d.trim();
      const sec = t.endsWith('ms') ? parseFloat(t) / 1000 : parseFloat(t);
      expect(sec).toBeGreaterThanOrEqual(0.34);
    }
    expect(s.display).toBe('inline');
    for (const v of s.box) expect(parseFloat(v)).toBe(0);
  });

  test('AC-3: prefers-reduced-motion 이어도 깜빡인다', async () => {
    const page = await open('http://m7-c.example.test/', '<p id="t">징글벨</p>', { reducedMotion: true });
    await expectMarks(page, '#t', ['징글벨']);
    expect(await page.evaluate(() => matchMedia('(prefers-reduced-motion: reduce)').matches)).toBe(true);
    const name = await page.locator(`#t ${MARK}`).first().evaluate((el) => getComputedStyle(el).animationName);
    expect(name).not.toBe('none');
  });

  test('AC-5: 표시 요소는 원문 대소문자를 보존한다', async () => {
    const page = await open('http://m7-d.example.test/', '<p id="t">Merry Christmas and Jingle Bells</p>');
    await expectMarks(page, '#t', ['Merry Christmas', 'Jingle Bells']);
    expect(await text(page, '#t')).toBe('Merry Christmas and Jingle Bells');
  });

  test('AC-6: 해제된 카테고리의 키워드는 표시하지 않는다', async () => {
    await setCategory('캐럴', false);
    const page = await open('http://m7-e.example.test/', '<p id="c">징글벨 노래</p><p id="x">산타 소식</p>');
    await expectMarks(page, '#x', ['산타']);
    expect(await marks(page, '#c')).toEqual([]);
  });

  test('AC-7: 겹치는 키워드는 체크된 카테고리 기준 최장 일치 하나', async () => {
    const page = await open('http://m7-f.example.test/', '<p id="t">크리스마스 세일 시작</p>');
    await expectMarks(page, '#t', ['크리스마스 세일']);
    await setCategory('크리스마스 광고', false);
    await expectMarks(page, '#t', ['크리스마스']);
    await setCategory('크리스마스 광고', true);
    await expectMarks(page, '#t', ['크리스마스 세일']);
    await setCategory('크리스마스', false);
    await expectMarks(page, '#t', ['크리스마스 세일']);
  });

  test('AC-8: 일치 규칙은 자동 제거와 같다', async () => {
    const page = await open(
      'http://m7-g.example.test/',
      '<p id="a">Santander scarol a couple of days</p><p id="b">업데이트 트리거 스트리밍</p><p id="c">xmas_tree 와 커플이</p>',
    );
    await expectMarks(page, '#c', ['xmas', '커플']);
    expect(await marks(page, '#a')).toEqual([]);
    expect(await marks(page, '#b')).toEqual([]);
  });

  test('AC-9: 입력창·편집 가능 영역·script/style 은 표시하지 않는다', async () => {
    const page = await open(
      'http://m7-h.example.test/',
      '<textarea id="ta">크리스마스</textarea><input id="in" value="크리스마스"><div id="ce" contenteditable="true">크리스마스 <b>산타</b></div><p id="t">크리스마스</p>',
    );
    await expectMarks(page, '#t', ['크리스마스']);
    expect(await marks(page, '#ce')).toEqual([]);
    expect(await marks(page, '#ta')).toEqual([]);
    expect(await page.locator('#ta').inputValue()).toBe('크리스마스');
    expect(await page.locator('#in').inputValue()).toBe('크리스마스');
    expect(await html(page, '#ce')).toBe('크리스마스 <b>산타</b>');
  });

  test('AC-10: 토글 OFF 이면 표시가 없다', async () => {
    await setToggle(false);
    const page = await open('http://m7-i.example.test/', '<p id="t">크리스마스 소식</p>');
    await page.waitForLoadState('load');
    await expect.poll(() => text(page, '#t')).toBe('크리스마스 소식');
    expect(await marks(page, '#t')).toEqual([]);
  });

  test('AC-11: 동적 추가 콘텐츠도 표시한다, OFF 중 추가분은 ON 이 되면 표시', async () => {
    const page = await open('http://m7-j.example.test/', '<div id="root"></div><p id="probe">산타</p>');
    await expectMarks(page, '#probe', ['산타']);
    await page.evaluate(() => {
      const p = document.createElement('p');
      p.id = 'd1';
      p.innerHTML = '새 <b>소식</b> 캐럴 모음';
      document.getElementById('root')!.appendChild(p);
    });
    await expectMarks(page, '#d1', ['캐럴']);
    await setToggle(false);
    await expectMarks(page, '#probe', []);
    await page.evaluate(() => {
      const p = document.createElement('p');
      p.id = 'd2';
      p.textContent = '크리스마스 이벤트';
      document.getElementById('root')!.appendChild(p);
    });
    expect(await marks(page, '#d2')).toEqual([]);
    await setToggle(true);
    await expectMarks(page, '#d2', ['크리스마스']);
    await expectMarks(page, '#d1', ['캐럴']);
  });

  test('AC-12,16: 토글 OFF 시 원문 복원, 다시 ON 이면 표시, 같은 요소·같은 문서', async () => {
    const original = '앞 <span class="x">크리스마스</span> 뒤 산타 <b>끝</b>';
    const page = await open('http://m7-k.example.test/', `<p id="t">${original}</p>`);
    await page.evaluate(() => {
      (document.getElementById('t') as any).__tag = 'orig';
    });
    await expectMarks(page, '#t', ['크리스마스', '산타']);
    await setToggle(false);
    await expect.poll(() => html(page, '#t')).toBe(original);
    expect(await marks(page)).toEqual([]);
    await setToggle(true);
    await expectMarks(page, '#t', ['크리스마스', '산타']);
    await setToggle(false);
    await expect.poll(() => html(page, '#t')).toBe(original);
    expect(await page.evaluate(() => (document.getElementById('t') as any).__tag)).toBe('orig');
    expect(await page.evaluate(() => (window as any).__marker)).toBe('same-document');
  });

  test('AC-13: 카테고리 해제/재체크가 새로고침 없이 반영된다', async () => {
    const page = await open('http://m7-l.example.test/', '<p id="c">징글벨 노래</p><p id="x">산타 소식</p>');
    await expectMarks(page, '#c', ['징글벨']);
    await setCategory('캐럴', false);
    await expectMarks(page, '#c', []);
    await expect.poll(() => html(page, '#c')).toBe('징글벨 노래');
    await expectMarks(page, '#x', ['산타']);
    await setCategory('캐럴', true);
    await expectMarks(page, '#c', ['징글벨']);
    expect(await page.evaluate(() => (window as any).__marker)).toBe('same-document');
  });

  test('AC-15: 수동 → 자동 전환 시 표시가 사라지고 텍스트가 대체된다', async () => {
    const original = '오늘 <i>크리스마스</i> 소식 산타';
    const page = await open('http://m7-m.example.test/', `<p id="t">${original}</p><p id="k">평범</p>`);
    await expectMarks(page, '#t', ['크리스마스', '산타']);
    await setMode('자동 제거');
    await expect.poll(async () => ((await text(page, '#t')) ?? '').trim()).toBe(REPLACEMENT);
    expect(await marks(page)).toEqual([]);
    expect(await text(page, '#k')).toBe('평범');
    expect(await page.evaluate(() => (window as any).__marker)).toBe('same-document');
  });

  test('AC-17: 열려 있는 여러 페이지가 모두 반영된다', async () => {
    const a = await open('http://m7-n.example.test/', '<p id="t">크리스마스 A</p>');
    const b = await open('https://m7-o.example.org/', '<p id="t">xmas B</p>');
    await expectMarks(a, '#t', ['크리스마스']);
    await expectMarks(b, '#t', ['xmas']);
    await setToggle(false);
    await expectMarks(a, '#t', []);
    await expectMarks(b, '#t', []);
    await setToggle(true);
    await expectMarks(a, '#t', ['크리스마스']);
    await expectMarks(b, '#t', ['xmas']);
  });

  test('AC-18: 연속 변경 후 마지막 설정과 일치하고 표시가 중복되지 않는다', async () => {
    const page = await open('http://m7-p.example.test/', '<p id="t">크리스마스 산타</p>');
    await expectMarks(page, '#t', ['크리스마스', '산타']);
    await setToggle(false);
    await setToggle(true);
    await setMode('자동 제거');
    await setMode('수동 제거');
    await setToggle(false);
    await setToggle(true);
    await expectMarks(page, '#t', ['크리스마스', '산타']);
    expect(await text(page, '#t')).toBe('크리스마스 산타');
    // 표시가 중첩되지 않는다.
    expect(await page.locator(`${MARK} ${MARK}`).count()).toBe(0);
  });

  test('AC-19: 수동 제거 모드에서 이미지는 바뀌지 않는다', async () => {
    const src = 'http://m7-q.example.test/xmas_tree.png';
    const page = await context.newPage();
    await page.route('http://m7-q.example.test/', (r) =>
      r.fulfill({
        contentType: 'text/html; charset=utf-8',
        body: `<!doctype html><html><body><p id="t">산타</p><img id="i" alt="크리스마스" src="${src}"></body></html>`,
      }),
    );
    await page.route(src, (r) => r.fulfill({ status: 404, body: '' }));
    await page.goto('http://m7-q.example.test/');
    await expectMarks(page, '#t', ['산타']);
    expect(await page.locator('#i').getAttribute('src')).toBe(src);
    expect(await page.locator('#i').getAttribute('alt')).toBe('크리스마스');
  });
});

test('AC-14: 자동 → 수동 전환 시 대체가 복원되고 표시된다', async () => {
  const original = '오늘 <i>크리스마스</i> 소식 산타';
  const page = await open('http://m7-r.example.test/', `<p id="t">${original}</p>`);
  await expect.poll(async () => ((await text(page, '#t')) ?? '').trim()).toBe(REPLACEMENT);
  expect(await marks(page)).toEqual([]);
  await setMode('수동 제거');
  await expectMarks(page, '#t', ['크리스마스', '산타']);
  expect(await text(page, '#t')).toBe('오늘 크리스마스 소식 산타');
  await setToggle(false);
  await expect.poll(() => html(page, '#t')).toBe(original);
});

test('AC-10b: 자동 제거 모드에서는 표시하지 않고 대체한다', async () => {
  const page = await open('http://m7-s.example.test/', '<p id="t">크리스마스 소식</p>');
  await expect.poll(async () => ((await text(page, '#t')) ?? '').trim()).toBe(REPLACEMENT);
  expect(await marks(page)).toEqual([]);
});

test('AC-20: removalMode=manual 만 저장돼도 표시, 알 수 없는 값은 자동 제거', async () => {
  await popup.evaluate(() => chrome.storage.local.set({ removalMode: 'manual' }));
  const a = await open('http://m7-t.example.test/', '<p id="t">크리스마스 소식</p>');
  await expectMarks(a, '#t', ['크리스마스']);
  await popup.evaluate(() => chrome.storage.local.set({ removalMode: 'foo' }));
  const b = await open('http://m7-u.example.test/', '<p id="t">크리스마스 소식</p>');
  await expect.poll(async () => ((await text(b, '#t')) ?? '').trim()).toBe(REPLACEMENT);
  expect(await marks(b)).toEqual([]);
});

test('AC-21: 매니페스트 권한은 storage 뿐', async () => {
  const manifest = JSON.parse(
    await popup.evaluate(async () => JSON.stringify(chrome.runtime.getManifest())),
  );
  expect(manifest.permissions ?? []).toEqual(['storage']);
});
