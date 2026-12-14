# 게시글 언어별 본문 (1단계) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 게시글 제목·slug·요약·본문을 언어별 행(`post_translation`)으로 옮기고, 조회·필터·SEO 를 그 테이블 기준으로 바꾼다.

**Architecture:** `post` 는 언어와 무관한 값과 원문 언어(`locale`)만 책임지고, `post_translation` 이 언어별 본문을 갖는다.
공개 조회는 항상 `post` 와 조인해 노출 조건을 건다. 1단계 동안 게시 액션은 옛 칸과 원문 행에 같이 쓴다.

**Tech Stack:** Next.js 16, Drizzle 0.45 / drizzle-kit 0.31, Postgres(Supabase, `comdraft` 스키마), Vitest, Lingui

**Spec:** `docs/superpowers/specs/2026-12-14-post-translations-design.md`

## Global Constraints

- 운영 DB 마이그레이션은 실행하지 않는다. 로컬만 `pnpm db:migrate:local`
- 마이그레이션은 데이터를 지우지 않는다 (테이블 생성, 복사, not null 해제만)
- 원문 행 판별은 `origin = 'original'` (글마다 하나, unique 부분 색인)
- 언어 값은 `LOCALES` (`ko`, `en`) 만, 클라이언트 값은 `isLocale` 로 확인
- 공개 조회는 `post.kind`, `post.visibility`, `post.banned_at` 조건을 `post` 에 건다. `post_translation` 만 따로 공개 조회하지 않는다
- 주석·테스트 이름은 기존처럼 한국어, Tailwind v4, 불필요한 console 금지
- `next.config.ts` 와 untracked 폴더(`app/[lang]/dev/`, `components/dev/`, `.coroader/`, `.hallmark/`, `.ua/`)는 건드리거나 커밋하지 않는다

## Review Focus

- 임시 조치된 글을 틀린 slug 로 열 때: 리다이렉트 없이 안내만 (실제 slug 노출 없음) → Task 4 테스트
- 번역본이 없는 화면 언어로 상세를 열 때: 원문 본문, 대표 주소는 원문 언어 주소, hreflang 없음 → Task 3 테스트
- 일부 공개 글: 목록·사이트맵에 어떤 언어로도 나오지 않음 → Task 3(사이트맵 입력은 공개 글만, 조회 조건 유지) 확인
- 다시 게시하면서 화면 언어가 바뀜: 원문 행이 새 언어로 옮겨지고 원문 행은 하나 → Task 5 로컬 DB 확인
- 원문 행이 없는 글(마이그레이션~배포 사이): 상세 404, 목록에서 빠짐, 오류 없음 → Task 4 확인, 보정 SQL(Task 1)

---

### Task 1: 스키마·마이그레이션·보정 SQL

**Files:**
- Modify: `lib/db/schema/post.ts` (`postTranslation` 테이블과 relations, `post` 의 `title/slug/excerpt/content` nullable)
- Create: `drizzle/0032_*.sql` (drizzle-kit generate 결과 + 끝에 복사 insert 추가)
- Create: `scripts/post-translation-backfill.sql`

**Interfaces:**
- Produces: `postTranslation` (`postId`, `locale: Locale`, `title`, `slug`, `excerpt`, `content: jsonb`, `origin: PostTranslationOrigin`,
  `sourceUpdatedAt: Date | null`, `createdAt`, `updatedAt`), `POST_TRANSLATION_ORIGINS = ['original', 'machine'] as const`,
  `type PostTranslationOrigin`
- 제약: PK `(post_id, locale)`, `post_translation_original_unique` unique `(post_id) where origin = 'original'`,
  `post_translation_locale_check`, `post_translation_origin_check`, `post_translation_source_updated_check`
  (`(origin = 'original') = (source_updated_at is null)`)

- [ ] **Step 1:** 스키마 작성 후 `pnpm db:generate`, 생성된 SQL 끝에 `--> statement-breakpoint` 로 복사 insert 추가
  (`select id, locale, title, slug, excerpt, content, 'original', published_at, updated_at from comdraft.post`)
- [ ] **Step 2:** `pnpm db:migrate:local` → 로컬에서 `select count(*) from comdraft.post` 와 원문 행 수가 같은지 확인
- [ ] **Step 3:** 보정 SQL 작성 (한 트랜잭션, 다시 실행해도 안전):
  1) `post.updated_at > 원문 행.updated_at` 이거나 언어가 다른 글의 원문 행 삭제, 2) 원문 행이 없는 글에 옛 칸으로 원문 행 insert
  (`on conflict (post_id, locale) do update` 로 같은 언어 machine 행은 원문으로 대체). 로컬에서 두 번 실행해 결과가 같은지 확인
- [ ] **Step 4:** Commit

### Task 2: 언어 고르기·주소 순수 함수

**Files:**
- Create: `lib/posts/translations.ts`, `lib/posts/translations.test.ts`

**Interfaces:**
- Produces:
  - `interface PostLanguage { locale: Locale; slug: string }`
  - `pickTranslation<T extends { locale: Locale; origin: PostTranslationOrigin }>(rows: T[], preferred: Locale): T | null`
    — preferred 행, 없으면 원문 행, 원문도 없으면 null
  - `buildPostLanguageUrls(origin: string, id: string, languages: PostLanguage[], sourceLocale: Locale): { languages: Record<string,string> } | undefined`
    — 언어가 2개 이상일 때만 `{ [locale]: url, 'x-default': 원문 url }`, 주소는 `localizePath(locale, getEncodedPostPath({ id, slug }))`

- [ ] **Step 1:** 테스트: `pickTranslation` (preferred 있음 / 없으면 원문 / 둘 다 없으면 null),
  `buildPostLanguageUrls` (1개면 undefined, 2개면 ko·en·x-default=원문, slug 퍼센트 인코딩)
- [ ] **Step 2:** `pnpm vitest run lib/posts/translations.test.ts` → FAIL
- [ ] **Step 3:** 구현
- [ ] **Step 4:** 테스트 PASS, Commit

### Task 3: 메타데이터·사이트맵

**Files:**
- Modify: `lib/posts/metadata.ts`, `lib/posts/metadata.test.ts`, `lib/seo/sitemap.ts`, `lib/seo/seo.test.ts`

**Interfaces:**
- Consumes: Task 2 `buildPostLanguageUrls`, `PostLanguage`
- Produces:
  - `PublishedPost` 에 `sourceLocale: Locale`, `languages: PostLanguage[]` 추가 (`locale`·`slug`·`title`·`excerpt`·`content` 는 보여 주는 행)
  - `SitemapPost = { id; updatedAt; sourceLocale: Locale; languages: PostLanguage[] }`

- [ ] **Step 1:** 테스트: 번역본이 있으면 `alternates.languages` 에 ko·en·x-default, 대표 주소는 보여 주는 행 언어;
  언어가 하나면 `languages` 없음 (지금과 같음); 조치된 글은 `{ robots }` 만 (hreflang 없음);
  사이트맵은 언어 행마다 한 줄, 2개 이상이면 서로 `alternates.languages`
- [ ] **Step 2:** FAIL 확인 → 구현 → PASS → Commit

### Task 4: 공개 조회 (상세·목록·사이트맵·OG)

**Files:**
- Modify: `lib/posts/queries.ts`, `app/[lang]/posts/[postPath]/page.tsx`, `app/[lang]/posts/[postPath]/opengraph-image.tsx`,
  `components/posts/post-list-item.tsx`, `lib/posts/post-list.ts`(주석), `components/posts/filters/language-filter.tsx`(주석)

**Interfaces:**
- Consumes: Task 1 `postTranslation`, Task 2 `pickTranslation`, Task 3 `PublishedPost`, `SitemapPost`
- Produces:
  - `getPublishedPost(id: string, locale: Locale): Promise<PublishedPost | null>` (React cache, 원문 행이 없으면 null)
  - `PostListItem` 에 `locale: Locale` 추가 (고른 행의 언어, 링크는 `localizePath(item.locale, getPostPath(item))`)
  - `getPostListPage(page, filters, locale: Locale)` — 필터 언어가 있으면 그 언어 행 inner join (그 언어 본문이 있는 글만),
    없으면 화면 언어 행 left join + 원문 행 inner join 후 coalesce
  - `firstImageSrc(content: SQL | AnyColumn)` — 본문 칸을 인자로
  - `listPublicPostPaths(): Promise<SitemapPost[]>`

- [ ] **Step 1:** 상세 페이지: 임시 조치 확인을 slug 리다이렉트보다 먼저 (조치된 글은 slug 를 보지 않고 안내만)
- [ ] **Step 2:** 조회 구현, `pnpm tsc --noEmit` 통과
- [ ] **Step 3:** 로컬 확인 (dev 서버): 기존 글 목록·상세·사이트맵 주소가 이전과 같음, 조치된 글을 틀린 slug 로 열면 안내만,
  로컬 DB 에 `machine` en 행을 하나 넣어 `?language=en` 필터·`/en` 상세 본문·hreflang·사이트맵 줄 확인 후 그 행 삭제
- [ ] **Step 4:** Commit

### Task 5: 게시 액션과 원문 행 쓰기

**Files:**
- Create: `lib/posts/translation-store.ts` (server-only)
- Modify: `lib/actions/posts.ts`

**Interfaces:**
- Produces: `writeOriginalTranslation(tx: Transaction, postId: string, values: { locale: Locale; title: string; slug: string; excerpt: string; content: JSONContent }): Promise<void>`
  — 같은 글의 다른 언어 원문 행 삭제 후 `(post_id, locale)` upsert (origin='original', source_updated_at=null, updated_at=now())

- [ ] **Step 1:** 게시 트랜잭션에서 post upsert(옛 칸 같이 쓰기 유지) 뒤 `writeOriginalTranslation` 호출
- [ ] **Step 2:** 로컬 확인: 새 글 게시 → 원문 행 1개, 다른 화면 언어로 다시 게시 → 원문 행이 새 언어로 1개, 게시 취소 → 행 cascade 삭제
- [ ] **Step 3:** Commit

### Task 6: 원문만 읽는 곳 (회차·관리자·스튜디오·이미지 정리)

**Files:**
- Modify: `lib/comlog/queries.ts`, `lib/admin/post-queries.ts`, `lib/actions/admin/posts.ts`, `lib/studio/queries.ts`, `lib/images/cleanup.ts`

**Interfaces:**
- Consumes: Task 1 `postTranslation`
- Produces: `originalTranslationOf(): SQL` (`lib/posts/kind.ts` 옆, `post_translation.post_id = post.id and origin = 'original'`)

- [ ] **Step 1:** 회차·관리자 상세·스튜디오·짝 글: `post.title/slug/excerpt/content` 대신 원문 행 조인
- [ ] **Step 2:** 관리자 제목 검색은 모든 언어 행 대상 (`exists ... ilike`), 관리자 삭제 기록의 제목은 원문 행
- [ ] **Step 3:** 이미지 정리: 사용 중 판단에 모든 언어 행 본문 + 옛 칸(`post.content`, 1단계 동안) 포함
- [ ] **Step 4:** `grep -rn "post\.\(title\|slug\|excerpt\|content\)"` 결과가 게시 액션의 같이 쓰기와 이미지 정리의 옛 칸뿐인지 확인
- [ ] **Step 5:** `pnpm test`, `pnpm tsc --noEmit`, `pnpm eslint` 통과, 로컬 회차 화면·관리자 게시글 화면 확인, Commit

### Task 7: 보안 검수·리뷰·PR

- [ ] **Step 1:** 공개 조회 경로마다 `kind/visibility/banned_at` 조건 확인, 조치된 글 OG·메타데이터·리다이렉트 확인
- [ ] **Step 2:** 브랜치 전체 코드 리뷰 (security-review 관점 포함), 지적 반영
- [ ] **Step 3:** 푸시·PR (운영 적용 순서: 마이그레이션 → 병합 → 보정 SQL 을 본문에 적음)
