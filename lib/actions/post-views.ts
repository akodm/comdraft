'use server';

import { cookies, headers } from 'next/headers';
import { getSession } from '@/lib/auth/session';
import { isPostId } from '@/lib/posts/post-id';
import { getViewerKey, VIEWER_COOKIE } from '@/lib/posts/post-view';
import { verifyViewerCookie } from '@/lib/posts/viewer-cookie';
import { consumeAnonymousViewAttempt } from '@/lib/posts/view-limit';
import { getComlogEntryOwnerId } from '@/lib/comlog/queries';
import { getPostAuthorId, recordViewIfDue } from '@/lib/posts/views';
import { getClientIp } from '@/lib/request-ip';
import { reportError } from '@/lib/observability/report-error';

/**
 * 게시글 상세가 브라우저에서 열린 뒤 조회를 기록한다 (화면에 결과를 알리지 않음)
 * - 없는 글, 글쓴이 본인, 서명이 맞는 쿠키가 없는 비로그인, 30일 안에 이미 센 사람은 기록하지 않음
 * - 쿠키는 서명을 검증한 뒤 uuid 부분만 방문자 ID 로 씀
 * - 비로그인 조회는 IP 당 횟수를 제한 (쿠키를 버리며 반복하는 부풀리기 방지)
 */
export async function recordPostView(postId: string): Promise<void> {
  await recordView(postId, getPostAuthorId, 'posts.record-view');
}

/**
 * comlog 회차 상세의 조회 기록 (규칙은 게시글과 같고, 셀 회차인지만 comlog 공개 규칙으로 판단)
 * - 일반 게시글 판단(getPostAuthorId)은 회차를 세지 않으므로 따로 둠
 */
export async function recordComlogEntryView(postId: string): Promise<void> {
  await recordView(postId, getComlogEntryOwnerId, 'comlog.record-view');
}

// 조회를 셀 글이면 작성자 id, 아니면 null 을 돌려주는 조회 함수
type FindAuthorId = (postId: string) => Promise<string | null>;

async function recordView(
  postId: string,
  findAuthorId: FindAuthorId,
  errorScope: string,
): Promise<void> {
  if (typeof postId !== 'string' || !isPostId(postId)) return;

  try {
    const authorId = await findAuthorId(postId);

    if (!authorId) return;

    const session = await getSession();
    const viewerKey = getViewerKey({
      sessionUserId: session?.user.id ?? null,
      viewerId:
        verifyViewerCookie(
          (await cookies()).get(VIEWER_COOKIE)?.value,
          process.env.BETTER_AUTH_SECRET,
        ) ?? undefined,
      authorId,
    });

    if (!viewerKey) return;

    if (
      !session &&
      !(await consumeAnonymousViewAttempt(getClientIp(await headers())))
    ) {
      return;
    }

    await recordViewIfDue(postId, viewerKey);
  } catch (error) {
    // 조회 기록 실패는 글 읽기에 영향을 주지 않음
    reportError(error, errorScope, { postId });
  }
}
