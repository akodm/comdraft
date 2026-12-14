-- 게시글 원문 행 보정 (post 의 옛 칸 → post_translation 원문 행)
--
-- 왜: 마이그레이션 0032 적용 뒤 새 코드가 배포되기 전까지 옛 코드는 post 의 옛 칸(title, slug, excerpt, content)만 쓴다.
--     그 사이 게시된 글은 원문 행이 없고, 다시 게시된 글은 원문 행이 낡는다.
-- 언제: 운영에서 0032 적용 → PR 병합(배포) 직후 한 번. 2단계(옛 칸 삭제) 직전에 한 번 더.
-- 다시 실행해도 안전: 옛 칸보다 새로운 원문 행은 건드리지 않는다.
--   (1단계 새 코드는 원문 행과 옛 칸을 같은 트랜잭션에서 같이 쓰므로, 원문 행의 updated_at 이 post.updated_at 보다 늦거나 같다)
--   이 판단은 "post.updated_at 은 원문 행과 같은 트랜잭션에서만 올린다"는 규칙에 기댄다 (lib/db/schema/post.ts 의 updatedAt 주석).
--   그 규칙을 깨는 코드가 생긴 뒤에는 이 SQL 을 다시 실행하지 말 것.
-- 실행 뒤: 사이트맵은 캐시되므로 /api/cron/sitemap 을 CRON_SECRET 으로 한 번 호출하거나 다음 게시·주간 크론을 기다린다
--   (보정으로 들어온 글이 사이트맵에 바로 반영되게).

begin;

-- 1) 낡았거나 언어가 다른 원문 행 삭제 (옛 코드가 다시 게시한 글)
delete from comdraft.post_translation t
using comdraft.post p
where t.post_id = p.id
  and t.origin = 'original'
  and p.title is not null
  and (t.updated_at < p.updated_at or t.locale <> p.locale);

-- 2) 원문 행이 없는 글에 옛 칸으로 원문 행 넣기 (같은 언어의 AI 번역 행이 있으면 원문으로 대체)
insert into comdraft.post_translation
  (post_id, locale, title, slug, excerpt, content, origin, source_updated_at, created_at, updated_at)
select p.id, p.locale, p.title, p.slug, p.excerpt, p.content, 'original', null, p.published_at, p.updated_at
from comdraft.post p
where p.title is not null
  and not exists (
    select 1 from comdraft.post_translation t
    where t.post_id = p.id and t.origin = 'original'
  )
on conflict (post_id, locale) do update set
  title = excluded.title,
  slug = excluded.slug,
  excerpt = excluded.excerpt,
  content = excluded.content,
  origin = 'original',
  source_updated_at = null,
  updated_at = excluded.updated_at;

commit;
