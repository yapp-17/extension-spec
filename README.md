# extension-spec

[uroboros-graph](https://github.com/pdh9523/uroboros-graph) 의 **스펙 저장소(SSOT)**. 개발 저장소는 [yapp-17/extension](https://github.com/yapp-17/extension).

| 경로 | 내용 | 누가 고치나 |
|---|---|---|
| `plan/` | 기획서(화면 단위 `.md`) | 사람 |
| `CONVENTIONS.md` | 프로젝트 규약 | 사람(AI 는 질문 이슈로 묻는다) |
| `verify.json` | 검증 어댑터(`wxt`)와 dev 게이트 검사 | 사람 |
| `catalog.json` | 요구사항 원장·진행 상태 | 도구가 PR 로 갱신, 사람이 병합 |
| `specs/<ID>/` | 요구사항별 계약·인수 조건·E2E | 도구가 PR 로 작성, 사람이 병합 |

사람의 결정은 이슈 코멘트(질문 답변)와 PR 병합으로만 한다. 설치·운영은 uroboros-graph 의 `docs/actions.md`, 확장 검증은 `docs/wxt.md`.
