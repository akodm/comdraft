# 게시글 번역 요청 구현 계획

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 게시 창에서 번역을 요청하면 Claude Sonnet 이 코드·주소를 뺀 글자만 번역해 다른 언어 본문을 자동 공개한다.

**Architecture:** comdraft 가 작업 행(원문 스냅숏 포함)을 만들고 실행기(fake / lambda)를 시작한다. 번역 함수는 작업 행만 읽고,
행 정책(RLS)으로 묶인 번역 전용 계정으로 machine 행을 쓴다. 조각 만들기·검증·재조립은 양쪽 저장소에 같은 규칙으로 둔다
(comdraft 는 가짜 실행기와 글자 수 검사, Lambda 는 실제 번역).

**Tech Stack:** Next.js 16, Drizzle 0.45, Lingui, Vitest (comdraft) / Node 22, postgres-js, Anthropic SDK, zod, node:test, Terraform (comdraft-lambda)

**Spec:** `docs/superpowers/specs/2026-12-14-translation-requests-design.md`

## Global Constraints

- 번역 모델 `sonnet` 고정, fallback 없음, 사용자 주간 사용량에 넣지 않음
- 하루 요청 10회(최근 24시간), 번역 글자 수 30,000자, 진행 중 15분 넘으면 `timed_out`
- `TRANSLATION_RUNNER` 가 `fake`·`lambda` 가 아니면 기능 꺼짐 (화면 숨김 + 서버 거절)
- 운영 마이그레이션·GRANT 는 사용자가 적용, 로컬은 `pnpm db:migrate:local`
- comdraft-lambda 에 prettier 금지, 본문·결과·토큰을 로그/Sentry 에 싣지 않음
- 커밋은 경로 지정, `next.config.ts` 와 untracked 폴더는 건드리지 않음

## Review Focus

1. 같은 글을 번역 진행 중에 다시 게시(번역 체크 켬/끔) → 옛 작업 결과가 새 원문의 번역을 덮지 않는다
2. AI 응답이 태그를 빠뜨리거나 더하거나 `<a href>` 같은 새 태그를 넣음 → `invalid_output`, 저장 없음
3. 인라인 코드·링크·이미지·코드 블록이 든 글 → 번역본에서 바이트 단위로 같다
4. 번역 계정으로 원문 행 update/delete, 작업 없는 insert → 정책이 막는다
5. 운영처럼 `TRANSLATION_RUNNER` 가 빈 환경 → 체크박스 없음, 서버 액션 직접 호출도 `translation_disabled`

---

## PR A (comdraft, 브랜치 `feat/translation-requests`)

### Task A1: 조각 만들기·검증·재조립 (순수 함수)

**Files:** Create `lib/translation/segments.ts`, `lib/translation/segments.test.ts`, `lib/translation/contract.ts`

**Interfaces — Produces:**
- `contract.ts`: `TRANSLATION_STATUSES`, `TranslationStatus`, `TRANSLATION_ERROR_CODES` (`translation_disabled`,`not_found`,`post_banned`,`user_banned`,`service_paused`,`too_long`,`daily_limit`,`superseded`,`runner_unavailable`,`timed_out`,`source_changed`,`invalid_output`,`llm_failed`), `TranslationErrorCode`, `TRANSLATION_MAX_CHARS = 30_000`, `TRANSLATION_DAILY_LIMIT = 10`, `TRANSLATION_STALE_MS = 15 * 60_000`, `TranslationSource { title: string; content: JSONContent }`
- `segments.ts`:
  - `extractSegments(source: TranslationSource): Segment[]` — `Segment { id: string; text: string }`, 제목은 id `title`, 블록은 `b0`, `b1`… (문서 순회 순)
  - `countTranslatableChars(source): number` — 태그를 뺀 글자 수
  - `validateTranslatedSegments(source: Segment[], translated: Segment[]): { ok: true } | { ok: false; reason: string }`
  - `applySegments(source: TranslationSource, translated: Segment[]): TranslationSource` — 검증 통과를 전제로 재조립
- 태그: 서식 묶음 `<mN>…</mN>` (N 은 조각 안 번호), 인라인 코드 `<cN/>`, 줄바꿈 `<br/>`, 글자의 `& < >` 는 `&amp; &lt; &gt;`

- [ ] 테스트 먼저: 문단+굵게+링크, 인라인 코드, 코드 블록(조각 없음), 이미지(조각 없음), 목록·인용 안 문단, 줄바꿈, `<`가 든 글자, 빈 문서
  - 왕복: `applySegments(src, extractSegments(src))` 의 결과가 `src` 와 같다 (deepEqual)
  - 태그 순서를 바꾼 번역도 통과하고 재조립 결과의 마크/링크 href 는 원문 묶음 그대로
  - 거절: 태그 누락, 태그 추가(`<m9>`), 알 수 없는 태그(`<a href="x">`), 중첩, 인라인 코드 자리 누락, 조각 id 누락·추가, 태그 밖 `<`
  - `countTranslatableChars` 가 코드 블록·인라인 코드를 세지 않음
- [ ] 구현, `pnpm vitest run lib/translation` 통과
- [ ] 커밋 `feat(translation): 번역 조각 만들기·검증·재조립`

### Task A2: 스키마·마이그레이션·행 정책

**Files:** Modify `lib/db/schema/post.ts` (또는 새 `lib/db/schema/translation.ts` 와 index 내보내기), 생성 `drizzle/0033_*.sql`

- `postTranslationJob` 테이블 (설계 표 그대로, `source` jsonb `$type<TranslationSource>()`), check·부분 unique·색인
- `post_translation` 에 RLS: drizzle `pgPolicy` 4개(select/insert/update, 설계 조건) + `.enableRLS()`; 생성 SQL 이 기대와 다르면 마이그레이션 SQL 에 직접 추가하고 그 사실을 주석으로 남김
- [ ] `pnpm db:generate`, SQL 확인, `pnpm db:migrate:local`
- [ ] 로컬 DB 에서 정책 확인 스크립트(작업 공간, 커밋 안 함): 임시 역할에 설계 GRANT 를 주고 (1) running 작업 없이 insert → 거절 (2) running 작업 있을 때 machine insert → 성공 (3) original 행 update → 0행 (4) delete → 권한 오류. 앱 계정으로 원문 쓰기는 그대로 성공. 끝나면 임시 역할·행 정리
- [ ] 커밋 `feat(translation): 번역 작업 테이블과 번역 행 쓰기 정책`

### Task A3: 요청·상태 서비스와 실행기

**Files:** Create `lib/translation/request.ts`(+test), `lib/translation/runner.ts`, `lib/translation/lambda-runner.ts`(+test), `lib/translation/fake-runner.ts`, `lib/translation/store.ts`(server-only, DB), `lib/translation/status.ts`(+test)

**Interfaces — Produces:**
- `getTranslationRunnerKind(value = process.env.TRANSLATION_RUNNER): 'fake' | 'lambda' | null`
- `isTranslationEnabled(): boolean`
- `requestPostTranslation(userId: string, postId: string, deps?): Promise<{ status: 'requested'; jobIds: string[] } | { status: 'rejected'; code: TranslationErrorCode }>` — 설계 "요청 검사" 순서, 대상 언어 = `LOCALES` 중 원문 언어 제외 각각
- `checkTranslationRequest(input): TranslationErrorCode | null` — 순수 판정(테스트 대상): 실행기, 소유·종류·원문 유무, 조치·밴·중지, 글자 수, 하루 횟수
- `getPostTranslationStatus(userId, postId): Promise<PostTranslationState[]>` — `PostTranslationState { locale; state: 'running' | 'current' | 'outdated' | 'failed' | 'none'; errorCode: TranslationErrorCode | null }`, 판정은 순수 함수 `resolveTranslationState(job, row, postUpdatedAt, now)` 로 분리해 테스트
- 실행기: `TranslationRunner { start(jobId: string): Promise<void> }`; lambda 는 `lib/generation/lambda-runner.ts` 의 서명 로직을 공용 함수 `signedPost(url, body, config)` 로 빼서 재사용 (`TRANSLATION_API_URL`, 키는 `GENERATION_AWS_*`)
- fake: `after()`/`setTimeout` 로 잠시 뒤 running → 조각마다 `[EN] `/`[KO] ` 접두사 번역 → `applySegments` → 앱 계정으로 machine 행 upsert(설계 6번과 같은 트랜잭션 규칙: 작업 running→completed 0행이면 중단, `post.updated_at` 비교) — 이 저장 함수 `saveMachineTranslation(jobId, result)` 를 store 에 두고 fake 만 씀
- [ ] 테스트 먼저 (`checkTranslationRequest` 의 각 거절 코드와 통과, `resolveTranslationState` 의 다섯 상태와 15분 경과, 실행기 종류 판정, lambda 실행기가 202 외 응답에 예외)
- [ ] 구현, 테스트 통과, 커밋 `feat(translation): 번역 요청·상태 조회와 실행기`

### Task A4: 게시 액션과 서버 액션

**Files:** Modify `lib/actions/posts.ts`; Create `lib/actions/translation.ts`; Modify `lib/studio/queries.ts`

- `publishDraft(..., locale, authorDisplay, translate = false)`: 게시 결과에 `translation: 'requested' | TranslationErrorCode | null` 추가 (게시 성공과 독립, 요청 예외는 `reportError` 후 `runner_unavailable`). 회차(kind≠post)는 무시
- `lib/actions/translation.ts`: `requestTranslation(postId)` (세션 사용자), `readTranslationStatus(postId)`
- `StudioDraft.publishTranslation: { enabled: boolean; sourceLocale: Locale; requested: boolean; hasTranslation: boolean }` — sourceLocale 기본값 규칙은 설계 그대로, `requested` 는 PR A 에서 항상 false
- [ ] 기존 게시 액션 테스트에 translate 분기 추가 (요청 실패가 published 결과를 바꾸지 않음, comlog 는 요청 안 함)
- [ ] 커밋 `feat(translation): 게시할 때 번역 요청`

### Task A5: 화면 (게시 창·상태 줄)

**Files:** Modify `components/studio/publish-dialog.tsx`, `components/studio/publish-actions.tsx`, `components/studio/draft-editor.tsx`; Create `components/studio/translation-status.tsx`; Lingui 추출

- 게시 창: 원문 언어 선택(라디오/셀렉트), "번역해서 함께 게시 (→ 언어명)" 체크박스 (enabled·일반 글일 때만), 다시 게시+번역본 있음+체크 끔이면 안내
- 상태 줄: 게시된 일반 글이면 언어별 상태 배지, running 이면 5초 폴링, failed/outdated 면 "번역 다시 요청" 버튼, 거절 코드별 문구
- 아이콘은 lucide (`Languages`, `Loader2`, `RotateCw` 등), Tailwind v4
- [ ] `pnpm lingui extract`(프로젝트 스크립트) 후 en 문구 채움
- [ ] 로컬 dev 에서 `TRANSLATION_RUNNER=fake` 로 게시→번역 완료→`/en/posts/...` 공개, 비운 환경에서 숨김 확인 (로그인이 필요하면 액션을 스크립트로 확인하고 그 사실을 남김)
- [ ] 커밋 `feat(translation): 게시 창 번역 요청과 스튜디오 번역 상태`

### Task A6: 문서·환경 견본

- `.env.example` 에 `TRANSLATION_RUNNER`, `TRANSLATION_API_URL` 설명, `.env.development` 는 사용자 파일이라 건드리지 않고 안내만
- 커밋 `docs(translation): 번역 실행기 환경 변수`

## PR C (comdraft-lambda, 브랜치 `feat/translation`)

### Task C1: 공통 규칙 이식
- `src/translation/contract.ts`, `src/translation/segments.ts`(+test) — comdraft A1 과 같은 코드·같은 테스트 표 (파일 머리에 "comdraft lib/translation/* 와 같게 유지")
- `src/translation/text.ts`(+test): `createPostSlug`, `extractPostExcerpt`, 제목 정리 — comdraft 와 같은 입력·출력 표
### Task C2: 작업 저장소와 실행
- `src/translation/jobs.ts`: `claim(jobId)` queued→running, `fail(jobId, code, usage)`, `complete(jobId, result, usage)` (설계 6번 트랜잭션), `isServicePaused()`
- `src/translation/run.ts`(+test, 가짜 llm·저장소): 흐름 1–7, 실패 코드 매핑, 사용량 합산
### Task C3: 번역 호출
- `src/translation/translate.ts`(+test): 시스템 프롬프트, zod 스키마 `{ segments: { id, text }[] }`, `StageCall { model: 'sonnet', effort: 'low', fallback: null }`, maxTokens 32000; `Stage` 에 `translate` 추가가 필요하면 models.ts 표도 갱신
### Task C4: 진입점·빌드·인프라
- `src/translation/handler.ts`, `package.json` build 에 두 번째 esbuild, smoke 확인
- `infra/translation.tf`: archive, Lambda(300초, 동시 2, 재시도 0), `/translations` 리소스·모델·메서드·통합·권한, deployment triggers 갱신, 변수(`translation_database_url` 등)와 `terraform.tfvars.example`, `src/infra-env.test.ts` 견본 테스트 갱신
- `infra/translation-db-role.sql`: 설계 GRANT
### Task C5: README·SECURITY 갱신, `pnpm typecheck && pnpm test && pnpm build`

## PR B (comdraft, 브랜치 `feat/translation-trigger`, PR A 위)

### Task B1: 트리거 단어와 설정 칸
- `parseTrigger` 가 `translate` 를 `TriggerOptions.translate: boolean` 로 (테스트 먼저)
- 마이그레이션: `repository_auto_draft.translate`, `draft.translate_on_publish`
- 자동 초안이 초안을 만들 때 `translateOnPublish = setting.translate || trigger.translate` (run.ts / store 경로, 테스트)
### Task B2: 설정 화면과 게시 창 기본값
- 저장소 자동 초안 설정 폼에 체크박스, 액션 저장·검증
- `StudioDraft.publishTranslation.requested` = 초안 `translate_on_publish` (새 게시일 때만)
- Lingui, 커밋
