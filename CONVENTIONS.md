# 프로젝트 규약

사람이 확정한 규약이다. AI 세션(스펙 작성·구현·감사)이 매번 읽는다. 여기 없는 결정이 필요하면 AI 는 임의로 정하지 않고 질문 이슈를 올린다. 답변이 병합되면 이 파일에 추가한다.

## 프로젝트

- 브라우저 확장 프로그램. 개발 저장소: `yapp-17/extension`
- 대상 브라우저는 Chromium(Chrome) 이다. Manifest V3.

## 스택

- 프레임워크는 [WXT](https://wxt.dev), 언어는 TypeScript(strict) 이다.
- 패키지 매니저는 pnpm 이다. `package.json` 에 `packageManager` 를 고정하고 `pnpm-lock.yaml` 을 커밋한다.
- **의존성은 사람이 추가한다.** 구현 세션은 pnpm 을 실행할 수 없어 락 파일을 갱신하지 못하고, 검증은 `pnpm install --frozen-lockfile` 이라 `package.json` 만 고치면 설치가 실패한다. 구현 중 새 의존성이 필요하면 `package.json` 을 고치지 말고 **질문 이슈로** 어떤 패키지가 왜 필요한지 묻는다. 이미 들어 있는 것으로 해결할 수 있는지 먼저 확인한다.
  - 런타임: `react`, `react-dom`
  - 개발: `wxt`, `@wxt-dev/module-react`, `typescript`, `vitest`, `jsdom`, `@testing-library/react`, `@testing-library/dom`, `@testing-library/user-event`, `@types/react`, `@types/react-dom`
- UI 프레임워크는 react로 한다.
- 스타일링은 필요하면 질문 이슈로 묻는다.

## 스크립트(`package.json`)

게이트와 검증이 아래 이름을 그대로 부른다. 이름을 바꾸지 않는다.

| 스크립트 | 내용 |
|---|---|
| `build` | `wxt build` — 산출물은 `.output/chrome-mv3` |
| `compile` | `tsc --noEmit` |
| `test` | 단위 테스트(Vitest) |

## 테스트

- 단위 테스트는 Vitest 로 소스 옆(`*.test.ts`)에 둔다. 브라우저 API 는 `wxt/testing/fake-browser` 의 가짜로 대체한다(`vitest.config.ts` 에 `WxtVitest` 설정이 있다).
- DOM·React 를 쓰는 테스트는 파일 맨 위에 `// @vitest-environment jsdom` 을 둔다. 기준 예시는 개발 저장소 `testing/dom.test.ts`, `testing/react.test.tsx` 이다.
- E2E 는 스펙의 `specs/<ID>/e2e/*.spec.ts` 에 Playwright(TypeScript)로 쓴다. 개발 저장소에 두지 않는다.
  - 확장은 환경변수 `EXTENSION_PATH`(빌드된 확장 경로)를 `chromium.launchPersistentContext` 의 `--disable-extensions-except` 와 `--load-extension` 으로 올린다.
  - `channel: 'chromium'` 을 쓰고 `headless` 를 켜지 않는다. 확장은 헤드풀 Chromium 이 필요하다.
  - 확장 ID 는 서비스 워커 URL(`chrome-extension://<id>/…`)에서 얻는다.
  - 고정 대기(`waitForTimeout`)와 외부 네트워크에 기대지 않는다.

## 구조와 보안

- WXT 규약을 따른다: `entrypoints/`(background, content, popup 등), `utils/`, `components/`, `public/`.
- `manifest` 의 권한(`permissions`, `host_permissions`)은 요구사항이 필요로 하는 최소만 요청한다. 권한을 늘리는 변경은 PR 본문에 이유를 적는다.
- 원격 코드를 내려받아 실행하지 않는다(MV3 금지 사항).
- 비밀(토큰, API 키)을 저장소에 두지 않는다.

## 설정 저장과 키워드 판별

- 제거 모드는 `chrome.storage.local` 의 키 `removalMode`(`"auto"` | `"manual"`)에 저장한다. 값이 `"manual"` 이 아니면(없거나 알 수 없는 값 포함) 자동 제거로 본다. 전체 토글·카테고리와 같은 저장 영역을 쓴다.
- 텍스트·이미지·수동 제거는 같은 카테고리별 키워드 목록과 일치 규칙을 쓴다. 목록은 `specs/MAIN-4/contract.md` 의 표가 기준이다(대소문자 무시, 한글·이모지 부분 일치, 영문 단어 경계 일치, `a couple of` 제외). 오탐이 발견되면 목록을 고친다.
