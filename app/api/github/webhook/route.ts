import { after, type NextRequest } from 'next/server';
import { recordUnexpectedFailure, runAutoDraft } from '@/lib/auto-draft/run';
import {
  excludeCommits,
  findPushTargets,
  findRepositoryIdByGithubRepoId,
} from '@/lib/auto-draft/store';
import {
  parsePushEvent,
  planPushEvent,
  verifyWebhookSignature,
} from '@/lib/auto-draft/webhook';
import { syncFailedComlogBacklog } from '@/lib/comlog/backlog';
import { refreshRepositoryPrivacy } from '@/lib/comlog/store';
import { getGithubWebhookSecret } from '@/lib/github/env';
import { flushReports, reportError } from '@/lib/observability/report-error';

const BRANCH_REF_PREFIX = 'refs/heads/';

// 로그에는 오류 메시지만 남김 (오류 객체에 요청·커밋 정보가 딸려 있을 수 있음)
const toErrorMessage = (error: unknown) =>
  error instanceof Error ? error.message : String(error);

/**
 * 푸시 페이로드의 공개 여부로 등록된 저장소 행을 갱신 (comlog GitHub 링크 표시에 씀)
 * - 추적 브랜치·푸시한 사람과 무관하게, 등록된 저장소일 때만
 * - 실패해도 자동 초안 처리는 이어감
 */
const syncRepositoryPrivacy = async (
  githubRepoId: number,
  isPrivate: boolean | null,
) => {
  if (isPrivate === null) return;

  try {
    const repositoryId = await findRepositoryIdByGithubRepoId(githubRepoId);

    if (repositoryId) await refreshRepositoryPrivacy(repositoryId, isPrivate);
  } catch (error) {
    reportError(error, 'github-webhook.repository-privacy', { githubRepoId });
  }
};

// 자동 초안 실행은 응답 뒤에 이어지므로 넉넉한 시간을 줌
export const maxDuration = 300;

/**
 * GitHub push 웹훅 수신 (커밋 트리거 자동 초안)
 * - 서명은 파싱 전의 원문 본문으로 검증 (틀리면 401)
 * - ping·push 외 이벤트, 브랜치가 아닌 ref 는 200 으로 무시
 * - 트리거가 있으면 응답 뒤에 초안 생성을 이어가고 202, 없으면 200
 */
export async function POST(request: NextRequest) {
  const rawBody = await request.text();

  if (
    !verifyWebhookSignature(
      getGithubWebhookSecret(),
      rawBody,
      request.headers.get('x-hub-signature-256'),
    )
  ) {
    return new Response('Unauthorized', { status: 401 });
  }

  if (request.headers.get('x-github-event') !== 'push') {
    return Response.json({ status: 'ignored' });
  }

  let payload: unknown;

  try {
    payload = JSON.parse(rawBody);
  } catch {
    return Response.json({ error: 'invalid_request' }, { status: 400 });
  }

  const event = parsePushEvent(payload);

  if (!event) {
    return Response.json({ error: 'invalid_request' }, { status: 400 });
  }

  await syncRepositoryPrivacy(event.repositoryId, event.repositoryPrivate);

  // 태그 등 브랜치가 아닌 ref 는 대상이 아님
  if (!event.ref.startsWith(BRANCH_REF_PREFIX)) {
    return Response.json({ status: 'ignored' });
  }

  const branch = event.ref.slice(BRANCH_REF_PREFIX.length);
  const targets = await findPushTargets(event.repositoryId, branch);
  let scheduled = 0;

  for (const target of targets) {
    // 이전에 실패한 회차 작업의 커밋을 먼저 밀린 커밋으로 반영 (실패해도 이번 푸시 처리는 이어감)
    try {
      await syncFailedComlogBacklog(target.userId, target.repositoryId);
    } catch (error) {
      reportError(error, 'github-webhook.sync-backlog', {
        repositoryId: target.repositoryId,
      });
    }

    const plan = planPushEvent(event, {
      branch,
      githubAccountId: target.githubAccountId,
    });

    if (plan.kind === 'exclude_forced') {
      await excludeCommits(
        target.userId,
        target.repositoryId,
        plan.shas,
        'force_push',
      );
    }

    if (plan.kind === 'trigger') {
      scheduled += 1;
      after(async () => {
        try {
          await runAutoDraft(target, plan);
        } catch (error) {
          // 실패 기록은 실행기가 남김 → 여기는 예상 밖 오류만 (커밋 내용은 남기지 않음)
          console.error(
            '[github-webhook] 자동 초안 실행 중 예상하지 못한 오류:',
            toErrorMessage(error),
          );
          const context = {
            repositoryId: target.repositoryId,
            triggerSha: plan.trigger.sha,
          };
          reportError(error, 'auto-draft.run', context);
          // 내역에서 보이도록 internal 실패 행을 남김 (같은 트리거 행이 이미 있으면 그대로)
          await recordUnexpectedFailure(target, plan).catch(
            (recordError: unknown) => {
              console.error(
                '[github-webhook] 실패 기록을 남기지 못함:',
                toErrorMessage(recordError),
              );
              reportError(recordError, 'auto-draft.record-failure', context);
            },
          );
        } finally {
          // 응답 뒤 실행이라 함수가 멈추기 전에 전송을 마침
          // (실행기가 삼키고 보고한 오류도 있음: 밀린 커밋 기록 실패, 실행기 시작 실패 등)
          await flushReports();
        }
      });
    }
  }

  return Response.json(
    { status: scheduled > 0 ? 'accepted' : 'ok' },
    { status: scheduled > 0 ? 202 : 200 },
  );
}
