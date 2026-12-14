'use server';

import type { JSONContent } from '@tiptap/core';
import { refresh } from 'next/cache';
import { and, eq, not, sql } from 'drizzle-orm';
import { requireSession } from '@/lib/auth/session';
import {
  getComlogProject,
  mergeProjectTech,
  refreshProjectRepoPrivacy,
  setProjectAuthorIfUnset,
} from '@/lib/comlog/store';
import { getComlogEntryPath } from '@/lib/comlog/paths';
import { revalidateComlogPages } from '@/lib/comlog/revalidate';
import { db } from '@/lib/db';
import { draft, post, type PostVisibility } from '@/lib/db/schema';
import {
  isDraftLocked,
  lockingJobExists,
  syncDraftJobs,
} from '@/lib/generation/jobs';
import { isLocale, type Locale } from '@/lib/i18n/config';
import {
  markImagesUsed,
  readDraftContentForUpdate,
  scheduleDraftImageCleanup,
} from '@/lib/images/cleanup';
import { parseImagePath, removeDisallowedImages } from '@/lib/images/rules';
import {
  translateAfterPublish,
  type PublishTranslationOutcome,
} from '@/lib/translation/after-publish';
import { requestPostTranslation } from '@/lib/translation/request';
import {
  parseAuthorDisplay,
  type AuthorDisplaySettings,
} from '@/lib/posts/author-display';
import { canUnpublishPost } from '@/lib/posts/moderation';
import { checkPublishable } from '@/lib/posts/post-content';
import { createPostId } from '@/lib/posts/post-id';
import { getPostPath } from '@/lib/posts/post-path';
import { buildPostValues, parsePostVisibility } from '@/lib/posts/post-values';
import { normalizeTags } from '@/lib/posts/tags';
import { writeOriginalTranslation } from '@/lib/posts/translation-store';
import type { DraftKind } from '@/lib/studio/options';
import { parseDraftDocument } from '@/lib/studio/draft-content';
import { getDraftKind, isOwnedDraft } from '@/lib/studio/queries';
import { revalidateSitemap } from '@/lib/seo/revalidate-sitemap';
import { reportError } from '@/lib/observability/report-error';
import { getSupabaseUrl } from '@/lib/supabase/server';

export type PublishDraftResult =
  | {
      status: 'published';
      id: string;
      slug: string;
      // 게시하면서 저장한 제목 (화면의 사이드바 제목을 맞추는 데 사용)
      title: string;
      visibility: PostVisibility;
      // 게시된 글의 로케일 없는 공개 주소 (일반 글은 /posts/..., 회차는 /comlog/.../...)
      path: string;
      // 번역 요청 결과 (요청하지 않았으면 null, 실패해도 게시는 끝남)
      translation: PublishTranslationOutcome;
    }
  // 아직 채우지 않은 빈칸이 남아 있음
  | { status: 'has_blanks'; count: number }
  | { status: 'no_title' }
  // 본문 형식이나 공개 범위, 언어, 작성자 표시가 올바르지 않음
  | { status: 'invalid' }
  // AI 작성 중이라 편집 잠금
  | { status: 'locked' }
  // comlog 회차인데 프로젝트가 없거나 꺼져 있음 (게시할 수 없음)
  | { status: 'comlog_disabled' }
  | { status: 'not_found' };

/**
 * 초안 게시 (다시 게시도 같은 액션)
 * - 화면 내용 그대로 게시되도록 초안 본문도 함께 저장 (잠금 조건은 자동 저장과 같음)
 * - 초안에는 편집기 본문 그대로, 게시글에는 정리한 본문 스냅샷을 저장
 * - 다시 게시하면 같은 게시글 행을 갱신: id 와 처음 게시한 시각은 유지
 * - 서버 액션 인자는 신뢰할 수 없으므로 공개 범위와 언어, 작성자 표시를 직접 확인
 * - 작성자 표시(이름 방식, 별명, 프로필 사진·링크)는 글마다 저장하고 다시 게시하면 새로 고른 값으로 바꿈
 * - 이미지는 초안 본문과 게시글 모두 그 사용자의 공개 버킷 주소만 남김
 * - 바뀌기 전 초안 본문, 새 초안·게시글 본문에 든 이미지는 같은 트랜잭션에서 마지막 사용 시각을 갱신
 * - 게시 후 응답 뒤에 쓰지 않는 이미지를 정리 (게시글 본문의 이미지도 쓰는 것으로 셈)
 * - 초안 태그를 정규화해 게시글로 복사
 * - 초안 종류(post / comlog)를 게시글로 복사. 회차는 비공개 공개 범위도 허용하고,
 *   프로젝트가 없거나 꺼져 있으면 게시하지 않음
 * - 회차를 게시하면 프로젝트 기술 스택에 태그를 합치고, 첫 회차면 작성자 표시를 프로젝트에 채움
 * - translate 가 true 인 일반 글은 게시가 끝난 뒤 번역을 요청 (요청 결과는 translation 으로만 알리고 게시는 그대로)
 */
export async function publishDraft(
  repositoryId: string,
  draftId: string,
  contentJson: string,
  visibility: PostVisibility,
  locale: Locale,
  authorDisplay: AuthorDisplaySettings,
  translate = false,
): Promise<PublishDraftResult> {
  const { user } = await requireSession();
  const parsed = parseDraftDocument(contentJson);
  const checkedAuthor = parseAuthorDisplay(authorDisplay);

  // 소유 확인과 종류 조회를 함께 함 (초안 종류가 공개 범위 검사에 필요)
  const kind = await getDraftKind(user.id, repositoryId, draftId);

  if (!kind) {
    return { status: 'not_found' };
  }

  const checkedVisibility = parsePostVisibility(visibility, kind);

  if (!parsed || !checkedVisibility || !checkedAuthor || !isLocale(locale)) {
    return { status: 'invalid' };
  }

  const project =
    kind === 'comlog' ? await getComlogProject(user.id, repositoryId) : null;

  if (kind === 'comlog' && (!project || !project.enabled)) {
    return { status: 'comlog_disabled' };
  }

  // 시간 초과된 작업 정리, 완료한 결과 반영 (반영되면 잠금이 풀림)
  await syncDraftJobs(draftId);

  const imageRule = { imageOwnerId: user.id, supabaseUrl: getSupabaseUrl() };

  // 순수 검사와 정리 단계: 잘못된 구조나 지나치게 깊은 중첩은 서버 오류가 아니라 invalid
  let content: JSONContent;
  let title: string;
  let values: ReturnType<typeof buildPostValues>;

  try {
    // 초안 본문도 DB 에 들어가므로 자동 저장과 같은 이미지 규칙으로 먼저 정리
    content = removeDisallowedImages(
      parsed,
      (src) =>
        parseImagePath(imageRule.supabaseUrl, src, imageRule.imageOwnerId) !==
        null,
    );

    const check = checkPublishable(content);

    if (check.status !== 'ok') {
      return check;
    }

    title = check.title;
    values = buildPostValues(
      content,
      title,
      locale,
      checkedVisibility,
      imageRule,
    );
  } catch {
    return { status: 'invalid' };
  }

  const result = await db.transaction(
    async (tx): Promise<PublishDraftResult> => {
      const previous = await readDraftContentForUpdate(tx, draftId);
      const [updated] = await tx
        .update(draft)
        .set({ content, title, status: 'published' })
        .where(and(eq(draft.id, draftId), not(lockingJobExists(draft.id))))
        .returning({ id: draft.id, tags: draft.tags });

      // AI 작성 작업이 잠근 초안: 게시글을 쓰지 않고 끝냄
      if (!updated) {
        return { status: 'locked' };
      }

      // 초안 태그를 게시글로 복사 (다시 게시하면 그때의 초안 태그로 바꿈)
      const tags = normalizeTags(updated.tags);
      const author = {
        authorDisplay: checkedAuthor.mode,
        authorNickname: checkedAuthor.nickname,
        showAuthorProfile: checkedAuthor.showProfile,
      };
      const [published] = await tx
        .insert(post)
        .values({
          id: createPostId(),
          draftId,
          userId: user.id,
          kind,
          ...values,
          ...author,
          tags,
        })
        .onConflictDoUpdate({
          target: post.draftId,
          set: {
            title: values.title,
            slug: values.slug,
            excerpt: values.excerpt,
            content: values.content,
            visibility: values.visibility,
            locale: values.locale,
            ...author,
            tags,
            updatedAt: sql`now()`,
          },
        })
        .returning({
          id: post.id,
          visibility: post.visibility,
        });

      // 언어별 본문의 원문 행 (공개 화면은 이 행을 읽음, 위의 옛 칸은 1단계 동안 되돌리기용으로 같이 씀)
      await writeOriginalTranslation(tx, published.id, values);

      await markImagesUsed(tx, user.id, [previous, content, values.content]);

      return {
        status: 'published',
        id: published.id,
        slug: values.slug,
        title,
        visibility: published.visibility,
        // 회차는 프로젝트 주소 아래 (위에서 프로젝트가 있음을 확인함)
        path: project
          ? getComlogEntryPath(project, { ...published, slug: values.slug })
          : getPostPath({ id: published.id, slug: values.slug }),
        translation: null,
      };
    },
  );

  if (result.status === 'published' && kind === 'comlog') {
    await afterComlogPublish(user.id, repositoryId, draftId, checkedAuthor);
  }

  if (result.status === 'published') {
    // 게시가 커밋된 뒤 번역 요청 (원문 스냅숏과 수정 시각이 방금 게시한 값이 되도록)
    result.translation = await translateAfterPublish(
      requestPostTranslation,
      {
        userId: user.id,
        postId: result.id,
        kind,
        translate: translate === true,
      },
      (error) => reportError(error, 'translation.after-publish'),
    );
    scheduleDraftImageCleanup(draftId);
    // 사이트맵에 새 글 또는 바뀐 수정 시각·공개 범위를 바로 반영
    revalidateSitemap();
    // 게시 후 화면이 게시글로 이동하므로, 뒤로 가기로 돌아온 편집기가 게시 전 본문을 띄우지 않도록
    // 현재 화면(편집기)의 캐시를 게시한 본문으로 새로 고침
    refresh();
  }

  return result;
}

// 회차 게시 뒤 프로젝트 쪽 후처리: 실패해도 게시는 이미 끝났으므로 오류만 기록
async function afterComlogPublish(
  userId: string,
  repositoryId: string,
  draftId: string,
  author: AuthorDisplaySettings,
): Promise<void> {
  try {
    const [row] = await db
      .select({ tags: post.tags })
      .from(post)
      .where(eq(post.draftId, draftId))
      .limit(1);

    await mergeProjectTech(userId, repositoryId, row?.tags ?? []);
    await setProjectAuthorIfUnset(userId, repositoryId, author);
  } catch (error) {
    reportError(error, 'comlog.publish-project-update', { repositoryId });
  }

  // 저장소 공개 여부를 GitHub 와 다시 맞춤 (스스로 실패를 삼킴)
  await refreshProjectRepoPrivacy(userId, repositoryId);
  revalidateComlogPages();
}

export type UnpublishDraftResult =
  | { status: 'unpublished'; kind: DraftKind }
  // AI 작성 중이라 상태를 바꿀 수 없음
  | { status: 'locked' }
  // 임시 조치된 글 (취소 후 다시 게시하면 조치가 풀려서 막음)
  | { status: 'banned' }
  | { status: 'not_found' };

/**
 * 게시 취소 (게시글 삭제 + 초안을 작성 중 상태로 되돌림)
 * - 초안 본문은 그대로 남음
 * - 게시 취소 후 응답 뒤에 쓰지 않는 이미지를 정리 (게시글에만 남아 있던 이미지)
 */
export async function unpublishDraft(
  repositoryId: string,
  draftId: string,
): Promise<UnpublishDraftResult> {
  const { user } = await requireSession();

  if (!(await isOwnedDraft(user.id, repositoryId, draftId))) {
    return { status: 'not_found' };
  }

  await syncDraftJobs(draftId);

  if (await isDraftLocked(draftId)) {
    return { status: 'locked' };
  }

  const result = await db.transaction(
    async (tx): Promise<UnpublishDraftResult> => {
      const [current] = await tx
        .select({ bannedAt: post.bannedAt })
        .from(post)
        .where(and(eq(post.draftId, draftId), eq(post.userId, user.id)))
        .for('update');

      if (!current) {
        return { status: 'not_found' };
      }

      if (!canUnpublishPost(current)) {
        return { status: 'banned' };
      }

      const deleted = await tx
        .delete(post)
        .where(and(eq(post.draftId, draftId), eq(post.userId, user.id)))
        .returning({ id: post.id, kind: post.kind });

      if (deleted.length === 0) {
        return { status: 'not_found' };
      }

      await tx
        .update(draft)
        .set({ status: 'draft' })
        .where(eq(draft.id, draftId));

      return { status: 'unpublished', kind: deleted[0].kind };
    },
  );

  if (result.status === 'unpublished') {
    scheduleDraftImageCleanup(draftId);
    revalidateSitemap();
    // 회차였다면 공개 화면(목록·프로젝트·이전/다음)에서 바로 빠지도록
    if (result.kind === 'comlog') {
      revalidateComlogPages();
    }
  }

  return result;
}
