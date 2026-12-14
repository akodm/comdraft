# 게시글 다국어 구조와 AI 자동 번역 설계

## 의도

지금 게시글은 한 언어로만 있다. 게시할 때의 화면 언어가 `post.locale` 에 들어가고 제목·본문도 그 언어 하나뿐이라,
국문 글만 쌓이고 영문은 작성자가 따로 써야 한다.

게시글을 언어별 본문을 갖는 구조로 바꾸고, 게시 직전에 "번역 요청"을 하면 AI(Claude Sonnet)가 코드(코드 블록·인라인 코드)만
빼고 나머지를 번역해 다른 언어 본문을 만든다. 영문 글이 생기면 영문 검색 노출(SEO)에 유리하다.

## 범위

- **이번 작업 (1단계)**: 언어별 본문 테이블, 기존 데이터 이전, 그에 맞춘 조회·필터·SEO 코드
- **다음 작업**
  - 2단계(정리): 옛 칸 삭제와 이름 정리 (운영 배포 확인 뒤)
  - 번역 요청: 번역 작업 테이블, 게시 창의 번역 요청, 번역 Lambda (사용자가 원할 때)
  - 언어별로 따로 게시·내리기, 번역본 직접 편집 (나중)

## 목표 / 비목표 / 실패 기준

- 목표
  - 게시글 하나가 언어마다 제목·slug·요약·본문을 가진다. 언어가 늘어도 테이블 변경 없이 행만 는다
  - 목록 언어 필터는 "그 언어 본문이 실제로 있는 글"을 보여 준다
  - 번역본이 있으면 언어마다 자기 주소를 갖고 hreflang 으로 서로를 가리킨다
- 비목표
  - 이번 단계에서 번역을 실제로 만들지 않는다 (번역 행을 만드는 쪽은 번역 Lambda)
  - 회차(comlog)의 언어별 표시는 하지 않는다 (회차는 원문만 읽음, 데이터 구조는 같이 따름)
  - 초안(draft)은 그대로 한 언어 본문이다
- 실패 기준 (동작해도 실패로 보는 것)
  - 기존 글의 주소·대표 주소·목록 순서가 바뀐다
  - 임시 조치·일부 공개·비공개 글이 다른 언어 경로로 새어 나간다 (목록, 사이트맵, 상세, OG 이미지)
  - 마이그레이션 적용과 배포 사이에 운영 화면이 깨진다
  - 이미지 정리가 번역본에만 남은 이미지를 지운다

## 제약

- Next.js 16 / Drizzle / Supabase Postgres `comdraft` 스키마, Tailwind v4, Lingui (ko, en)
- 운영 마이그레이션은 사용자가 직접 적용한다 (마이그레이션 계정에 CREATE 권한 없음). 로컬은 `pnpm db:migrate:local`
- Lambda 는 최소 권한 DB 계정을 쓴다. Lambda 가 새 테이블·칸을 읽거나 쓰면 `infra/db-role.sql` 과 운영 GRANT 를 함께 늘린다
- 번역은 Claude Sonnet 만 쓰고, 사용자의 주간 사용량(비용 한도)에 넣지 않는다

## 접근 방식

### 데이터 구조 (사용자 선택: A)

| | 방식 | 장점 | 단점 |
|---|---|---|---|
| **A** | `post` 는 언어와 무관한 값, `post_translation` 에 언어별 한 행 | 언어 필터가 행 존재 여부, 색인 쉬움, 언어 추가는 행만 | 조회마다 조인 하나 |
| B | `post` 에 언어별 JSON 칸 | 테이블 그대로 | 필터·색인이 JSON 경로, 목록이 모든 언어 본문을 끌어옴 |
| C | 언어마다 `post` 행, 묶음 id | 기존 조회 거의 그대로 | 초안당 게시글 하나 규칙이 깨지고 공개 범위·조치·조회수가 언어마다 갈림 |

### 번역 Lambda 위치 (사용자 선택: 기존 저장소에 함수 추가)

| | 방식 | 판단 |
|---|---|---|
| **채택** | `comdraft-lambda` 에 `POST /translations` 경로와 번역 전용 Lambda 함수 (빌드 진입점 추가) | Anthropic 연동·Sentry·신호·단가 코드를 공유하면서 DB 계정·시간 제한·장애 범위는 분리 |
| | 같은 함수에서 요청 종류로 분기 | 가장 단순하지만 한 DB 계정이 게시글 본문까지 읽게 되어 최소 권한이 약해짐 |
| | 새 저장소 `comdraft-i18n-lambda` | 연동·SDK·단가표를 두 곳에서 관리 |

### 번역본 공개 (사용자 결정)

번역이 끝나면 자동으로 공개된다. 번역본은 별도 공개 설정이 없고 작성자가 원문에 고른 게시 설정(공개 범위, 작성자 표시, 태그,
임시 조치 상태)을 그대로 따른다. 이 값들이 `post` 한 행에만 있으므로 구조상 자동으로 그렇게 된다.

## 데이터 구조

### `post` (언어와 무관한 값)

남는 칸: `id`, `draft_id`, `user_id`, `visibility`, `kind`, `tags`, `published_at`, `updated_at`, `banned_at`, `ban_reason`,
`author_display`, `author_nickname`, `show_author_profile`, 그리고 `locale`.

- `locale` 은 **원문 언어**로 뜻을 정한다 (지금도 게시할 때의 언어라 값은 그대로). 2단계에서 `source_locale` 로 이름을 바꾼다
- `title`, `slug`, `excerpt`, `content` 는 1단계에서 nullable 로 바꾼다. 새 코드는 이 칸을 **읽지 않지만 원문 값을 같이 쓴다**
  (1단계 동안 이전 배포로 되돌려도 새 코드가 게시한 글이 깨지지 않게). 2단계에서 같이 쓰기를 멈추고 칸을 지운다

### `post_translation` (언어별 본문, 1단계에서 만듦)

| 칸 | 형식 | 설명 |
|---|---|---|
| `post_id` | text, FK → `post.id` on delete cascade | |
| `locale` | text, check in ('ko','en') | 이 본문의 언어 |
| `title` | text not null | 본문 첫 제목에서 뽑은 제목 |
| `slug` | text not null | 이 언어 제목에서 만든 slug (비어 있을 수 있음) |
| `excerpt` | text not null | 첫 문단 요약 |
| `content` | jsonb not null | 정리를 거친 본문 스냅샷 (Tiptap) |
| `origin` | text not null, check in ('original','machine') | 원문인지 AI 번역인지. 나중에 사람이 고친 번역 값을 더할 수 있음 |
| `source_updated_at` | timestamptz null | 번역한 원문의 `post.updated_at`. 원문 행은 null |
| `created_at`, `updated_at` | timestamptz not null default now() | |

- 기본키 `(post_id, locale)`: 글마다 언어당 한 행. 언어 필터의 `exists` 조회도 이 키를 씀
- 원문은 글마다 하나: `unique (post_id) where origin = 'original'`
- `check ((origin = 'original') = (source_updated_at is null))`
- 원문 행의 `locale` 은 `post.locale` 과 같아야 한다. DB 제약으로 걸기 어려워 앱(게시 액션)이 한 트랜잭션에서 맞춘다
- 언어 check 는 `post_locale_check` 처럼 지원 언어 목록으로 건다 (언어를 늘릴 때 두 check 를 함께 바꿈)

### `post_translation_job` (번역 작업, 번역 Lambda 단계에서 만듦, 설계만 확정)

`draft_prompt` 와 분리해 사용자 사용량 계산(`draft_prompt` 합계)에 저절로 들어가지 않게 한다.

| 칸 | 설명 |
|---|---|
| `id` text PK | |
| `post_id` FK cascade | 번역할 게시글 |
| `user_id` FK cascade | 요청한 사용자 (하루 요청 수 제한용) |
| `source_locale`, `target_locale` | |
| `source_updated_at` | 요청할 때의 원문 `post.updated_at` (완료 때 원문이 그 사이 바뀌었는지 확인) |
| `status` | queued / running / completed / failed |
| `error_code` | 실패 사유 코드 (본문 없이) |
| `model` | 'sonnet' 고정 (check) |
| `used_tokens`, `used_cost` | 서비스 비용 확인용 (사용자 한도에는 넣지 않음) |
| `channel` uuid unique | Realtime 신호 채널 |
| `created_at`, `started_at`, `finished_at` | |

- 같은 글·같은 대상 언어로 진행 중인 작업은 하나만: `unique (post_id, target_locale) where status in ('queued','running')`
- 사용자당 하루 요청 수 제한 (기본 10회, `user_id, created_at` 색인)

## 기존 데이터 이전 (2단계 마이그레이션)

**1단계 마이그레이션 (이번 PR)**
1. `post_translation` 생성
2. 기존 글을 모두 원문 행으로 복사:
   `insert into post_translation (post_id, locale, title, slug, excerpt, content, origin, created_at, updated_at)
   select id, locale, title, slug, excerpt, content, 'original', published_at, updated_at from post`
3. `post.title`, `slug`, `excerpt`, `content` 의 not null 해제

새 코드는 `post_translation` 만 읽고, 쓸 때는 원문 행과 옛 칸을 함께 쓴다. 옛 코드는 마이그레이션 뒤에도 옛 칸을 그대로 읽고 쓰므로,
마이그레이션 적용과 배포 사이에 운영 화면이 깨지지 않는다. 이전 배포로 되돌려도 옛 칸이 채워져 있어 깨지지 않는다.

**순서**: 사용자가 운영 마이그레이션 적용 → PR 병합(배포) → 배포 직후 **보정 SQL** 실행.
그 사이 옛 코드로 게시·다시 게시된 글은 원문 행이 없거나 낡을 수 있으므로, 같은 PR 에 다시 실행해도 안전한 보정 SQL
(`scripts/post-translation-backfill.sql`) 을 두고 배포 직후 사용자가 한 번 실행한다.
- 원문 행이 없는 글: 옛 칸으로 원문 행을 넣음
- 원문 행보다 `post.updated_at` 이 새로운 글: 원문 행을 옛 칸 값으로 덮음 (언어가 바뀌었으면 원문 행을 새 언어로 옮김)
- 1단계 동안 이미지 정리는 옛 칸(`post.content`)과 모든 언어 행을 함께 사용 중으로 센다 (그 사이 옛 칸에만 있는 이미지 보호)

**2단계 마이그레이션 (배포 확인 뒤 다음 PR)**
1. 같이 쓰기 코드 제거, 보정 SQL 한 번 더 (안전장치)
2. `post.title`, `slug`, `excerpt`, `content` 삭제
3. `post.locale` → `post.source_locale` 이름 변경

## 화면과 조회 규칙

### 본문 언어 고르기

- 상세: 화면 언어(`/{lang}`)의 행이 있으면 그 행, 없으면 원문 행
- 목록: 필터 언어 → 화면 언어 → 원문 순서로 고른 행의 제목·요약·썸네일. 언어 필터가 걸렸으면 링크는 **그 필터 언어 주소**
  (`/ko/posts?language=en` 에서 고른 영문 글은 `/en/posts/{영문 slug}-{id}` 로, 리다이렉트를 거치지 않게).
  필터가 없으면 지금처럼 화면 언어 주소 (원문으로 대체된 글도 그 slug 로 바로 열림)
- 게시글 OG 이미지: 상세와 같은 규칙 (그 화면 언어 행, 없으면 원문)
- 회차(comlog), 관리자 상세, 스튜디오, 짝 글 링크: 원문 행 (`post_translation.locale = post.locale`)

### 다시 게시

- 원문 행을 갱신한다 (옛 칸도 같이). 지금처럼 다시 게시할 때의 화면 언어가 원문 언어가 되므로, 언어가 바뀌면 한 트랜잭션에서
  옛 원문 행을 지우고 새 언어의 원문 행을 넣는다. 새 언어에 AI 번역 행이 있었다면 원문 행으로 대체된다

### 주소와 대표 주소

- 언어마다 자기 slug: `/{lang}/posts/{그 언어 slug}-{id}`
- 상세에서 slug 가 그 화면 언어에서 보여 줄 행의 slug 와 다르면 그 slug 주소로 영구 이동 (지금 규칙 그대로)
- 대표 주소(canonical)는 보여 주는 행의 언어 주소. 번역본이 없는 화면 언어로 열면 지금처럼 원문 언어 주소
- hreflang: 그 글의 모든 언어 행 주소 + `x-default` 는 원문 주소 (번역본이 없으면 hreflang 을 넣지 않아 지금과 같음)
- 사이트맵: 공개 글의 언어 행마다 한 줄, 서로를 hreflang 으로 가리킴
- 메타데이터의 `openGraph.locale`, JSON-LD `inLanguage` 는 보여 주는 행의 언어

### 언어 필터

`?language=en` 이면 `exists (select 1 from post_translation where post_id = post.id and locale = 'en')`.
공개·임시 조치·종류 조건은 지금처럼 `post` 에 건다.

## 보안

이번 단계에서 다루는 것
- **노출 조건은 `post` 에만 둔다.** `post_translation` 에는 공개 범위·조치 칸이 없다. 모든 공개 조회는 `post` 와 조인해
  `kind`, `visibility`, `banned_at` 조건을 거친다. 번역 행만 따로 공개 조회하는 함수를 만들지 않는다
- **임시 조치된 글은 모든 언어에서 숨는다.** 상세 안내만, 메타데이터 noindex, OG 이미지 없음, 목록·사이트맵 제외를 언어와 무관하게 적용
  - 상세는 **조치 확인을 slug 리다이렉트보다 먼저** 한다. 지금은 틀린 slug 로 열면 리다이렉트 주소로 실제 slug(제목)가 드러나는데,
    번역이 생기면 언어마다의 제목까지 드러나므로 이번에 함께 고친다
- **hreflang·대표 주소 목록은 메타데이터를 만드는 한 함수 안에서만** 만든다. 조치된 글은 넣지 않고, 일부 공개 글은 noindex 와 함께만
  (사이트맵·목록에서는 일부 공개 글을 아예 뺌)
- **일부 공개 글의 번역 주소는 사이트맵·목록에 넣지 않고 noindex 를 유지**한다
- **slug 와 주소**: 번역 slug 도 `createPostSlug` 로만 만들고 대표 주소·리다이렉트에는 퍼센트 인코딩 주소를 쓴다 (헤더 주입 방지)
- **이미지 정리**는 모든 언어 행의 본문을 사용 중으로 센다 (`post.content` 대신 `post_translation.content`)
- **게시 액션**은 소유 확인·잠금 검사 뒤 한 트랜잭션에서 `post` 와 원문 행을 쓴다. 클라이언트가 보낸 언어는 `isLocale` 로 확인한다
- **마이그레이션은 데이터를 지우지 않는다** (1단계는 복사와 nullable 만). 되돌릴 때는 새 테이블만 지우면 됨
- **관리자 검색**의 제목 검색은 모든 언어 행을 대상으로 하고, 기존처럼 `escapeLike` 로 패턴을 만든다

번역 Lambda 단계에서 다룰 것 (설계 확정)
- **요청 권한**: 게시글 주인만, 그 글이 임시 조치 상태이거나 사용자가 밴이거나 서비스 중지면 거절
- **비용 남용 방지**: 같은 글·언어 진행 중 작업 하나, 사용자당 하루 요청 수 제한, 본문 길이 상한. 사용자 한도에 안 넣는 대신 서비스 전체
  비용은 `used_cost` 로 집계해 관리자 화면·주간 보고에서 본다
- **프롬프트 주입 대비**: 본문은 데이터로만 보낸다 (작성자가 쓴 글이 "지시"로 읽히지 않게 구분자·도구 입력으로 전달).
  번역 결과는 구조로 검증한다
  - 번역은 Tiptap 문서의 텍스트 조각만 바꾸게 한다. 문서 구조(노드 종류·순서), 코드 블록과 인라인 코드 텍스트, 이미지 주소,
    링크 주소가 원문과 바이트 단위로 같아야 하고 다르면 실패로 끝낸다 (새 링크·이미지 끼워 넣기 차단)
  - 저장 전 `sanitizePostContent` 와 같은 정리를 한 번 더 거친다
- **최소 권한 DB 계정**: 번역 함수는 새 계정(`comdraft_translation`)을 쓴다. 읽기는 `post` 의 필요한 칸과 원문 행,
  쓰기는 `post_translation` insert/update 와 작업 상태 칸만. 기존 작성 Lambda 계정(`comdraft_lambda`)에는 게시글 본문 권한을 주지 않는다
- **번역 행은 `origin = 'machine'` 만 쓰고 원문 행을 덮지 않는다** (`on conflict ... where origin <> 'original'`)
- **원문이 번역 중에 바뀌면** (작업의 `source_updated_at` ≠ 현재 `post.updated_at`) 결과를 버리고 실패 처리
- 토큰·본문은 로그와 오류 보고에 싣지 않는다 (지금 Lambda 와 같은 규칙)

## Claude 가 정한 것

- `post_translation_job` 은 설계만 확정하고 실제 마이그레이션은 번역 Lambda 와 함께 만든다 (Lambda 권한과 칸을 같이 맞추기 위해)
- 원문을 다시 게시해도 기존 번역본은 내리지 않는다. 새 번역을 요청하면 끝날 때 교체되고, 요청하지 않으면 남은 번역본의
  `source_updated_at` 으로 "이전 원문 기준"임을 알 수 있다 (게시 창 안내는 번역 요청 단계에서)
- 원문 언어는 지금처럼 게시할 때의 화면 언어. 작성자가 원문 언어를 고르는 선택은 번역 요청 화면을 만들 때 함께
- 회차(comlog)는 원문 행만 읽는다 (언어별 표시는 범위 밖)
- 목록 썸네일은 고른 언어 행의 본문 첫 이미지 (번역은 이미지 주소를 바꾸지 않으므로 원문과 같음)
- 다시 게시할 때 원문 행의 `slug` 가 바뀌면 지금처럼 예전 주소가 새 주소로 영구 이동한다
- 1단계 동안 옛 칸에 같이 쓴다 (되돌리기 안전), 배포 직후 보정 SQL 을 사용자가 실행한다
- 다시 게시하면 원문 언어가 그때의 화면 언어로 바뀔 수 있다 (지금 동작 유지)
- 목록 링크는 언어 필터가 걸렸을 때만 그 언어 주소(없으면 화면 언어 유지), 게시글 OG 이미지는 상세와 같은 언어 규칙

## 빌더에게 맡기는 것

- 원문 행 조인과 언어 고르기 조인을 돕는 조회 함수의 이름·위치
- 언어 고르기 SQL 방식 (두 번 left join + coalesce, 또는 lateral)
- 테스트 구성 (순수 함수는 단위 테스트, 조회는 로컬 DB 로 확인)
