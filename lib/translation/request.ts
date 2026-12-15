import 'server-only';
import { getAiGenerationSetting } from '@/lib/admin/service-setting';
import type { Locale } from '@/lib/i18n/config';
import { reportError } from '@/lib/observability/report-error';
import type { TranslationErrorCode } from '@/lib/translation/contract';
import {
  checkTranslationRequest,
  getTranslationRunnerKind,
  resolveTranslationState,
  targetLocalesFor,
  type TranslationStateView,
} from '@/lib/translation/rules';
import { getTranslationRunner } from '@/lib/translation/runner';
import { countTranslatableChars } from '@/lib/translation/segments';
import {
  createTranslationJobs,
  failTranslationJob,
  loadTranslationContext,
  readTranslationStatusRows,
} from '@/lib/translation/store';

export type TranslationRequestResult =
  | { status: 'requested' }
  | { status: 'rejected'; code: TranslationErrorCode };

/**
 * 게시글 번역 요청 (게시 직후나 스튜디오의 "다시 요청")
 * - 검사 순서는 checkTranslationRequest, 통과하면 대상 언어마다 작업을 만들고 실행기를 시작
 * - 실행기 시작에 실패한 작업은 runner_unavailable 로 실패 처리하고 요청 결과도 그 코드
 * - userId 는 세션 사용자여야 함 (호출하는 서버 액션이 확인)
 */
export async function requestPostTranslation(
  userId: string,
  postId: string,
): Promise<TranslationRequestResult> {
  const kind = getTranslationRunnerKind();

  if (!kind) {
    return { status: 'rejected', code: 'translation_disabled' };
  }

  const [context, setting] = await Promise.all([
    loadTranslationContext(userId, postId),
    getAiGenerationSetting(),
  ]);
  const source = context.source;
  const targets = source ? targetLocalesFor(source.locale) : [];
  const code = checkTranslationRequest({
    runnerEnabled: true,
    requesterId: userId,
    post: context.post
      ? {
          userId: context.post.userId,
          kind: context.post.kind,
          bannedAt: context.post.bannedAt,
          hasOriginal: source !== null,
        }
      : null,
    userBanned: context.userBanned,
    servicePaused: setting.paused,
    translatableChars: source ? countTranslatableChars(source.value) : 0,
    recentJobCount: context.recentJobCount,
    targetCount: targets.length,
  });

  if (code) {
    return { status: 'rejected', code };
  }

  // 검사를 통과했으면 글과 원문이 있음
  if (!context.post || !source) {
    return { status: 'rejected', code: 'not_found' };
  }

  const created = await createTranslationJobs({
    userId,
    postId,
    sourceLocale: source.locale,
    sourceUpdatedAt: context.post.updatedAt,
    source: source.value,
    targets,
  });

  // 동시에 들어온 다른 요청이 먼저 상한을 채움
  if (created.status === 'daily_limit') {
    return { status: 'rejected', code: 'daily_limit' };
  }

  const { jobIds } = created;
  const runner = getTranslationRunner(kind);
  let failed = false;

  for (const jobId of jobIds) {
    try {
      await runner.start(jobId);
    } catch (error) {
      failed = true;
      reportError(error, 'translation.start-runner', { jobId });
      await failTranslationJob(jobId, 'runner_unavailable');
    }
  }

  return failed
    ? { status: 'rejected', code: 'runner_unavailable' }
    : { status: 'requested' };
}

export interface PostTranslationStatus extends TranslationStateView {
  locale: Locale;
}

// 글 주인에게 보여 줄 언어별 번역 상태 (원문 언어 제외, 남의 글이면 null)
export async function getPostTranslationStatus(
  userId: string,
  postId: string,
): Promise<PostTranslationStatus[] | null> {
  const data = await readTranslationStatusRows(userId, postId);

  if (!data || data.post.kind !== 'post') {
    return null;
  }

  const now = new Date();

  return targetLocalesFor(data.post.locale).map((locale) => ({
    locale,
    ...resolveTranslationState({
      job: data.jobs.find((job) => job.targetLocale === locale) ?? null,
      row: data.rows.find((row) => row.locale === locale) ?? null,
      postUpdatedAt: data.post.updatedAt,
      now,
    }),
  }));
}
