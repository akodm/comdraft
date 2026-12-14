import { LOCALES, type Locale } from '@/lib/i18n/config';
import type { DraftKind } from '@/lib/studio/options';
import {
  TRANSLATION_DAILY_LIMIT,
  TRANSLATION_MAX_CHARS,
  TRANSLATION_STALE_MS,
  type TranslationErrorCode,
  type TranslationJobStatus,
} from '@/lib/translation/contract';

/**
 * 번역 요청·상태의 순수 규칙 (서버 전용 모듈과 분리해 테스트)
 */

// 번역 실행기 (TRANSLATION_RUNNER). 그 밖의 값이나 빈 값이면 번역 기능 꺼짐
// (운영 기본값이 가짜 번역이 되지 않도록 fake 도 명시해야 켜짐)
export type TranslationRunnerKind = 'fake' | 'lambda';

export const getTranslationRunnerKind = (
  value: string | undefined = process.env.TRANSLATION_RUNNER,
): TranslationRunnerKind | null =>
  value === 'fake' || value === 'lambda' ? value : null;

export const isTranslationEnabled = () => getTranslationRunnerKind() !== null;

// 번역 대상 언어: 원문 언어를 뺀 지원 언어 (LOCALES 순서)
export const targetLocalesFor = (source: Locale): Locale[] =>
  LOCALES.filter((locale) => locale !== source);

// 요청을 판단하는 데 필요한 값 (서버가 DB 에서 모아 넘김)
export interface TranslationRequestFacts {
  runnerEnabled: boolean;
  requesterId: string;
  // 글이 없으면 null. hasOriginal: 원문 행이 있음
  post: {
    userId: string;
    kind: DraftKind;
    bannedAt: Date | null;
    hasOriginal: boolean;
  } | null;
  userBanned: boolean;
  servicePaused: boolean;
  // 코드·태그를 뺀 번역할 글자 수
  translatableChars: number;
  // 최근 24시간 동안 이 사용자가 만든 번역 작업 수
  recentJobCount: number;
  // 이번 요청이 만들 작업 수 (대상 언어 수)
  targetCount: number;
}

/**
 * 번역 요청 거절 사유 (받으면 null)
 * - 순서: 기능 꺼짐 → 글·소유·종류·원문 → 글 조치 → 사용자 밴 → AI 중지 → 글자 수 → 하루 요청 수
 * - 남의 글·없는 글·회차는 같은 not_found (글 존재를 드러내지 않음)
 */
// 지난 24시간 작업 수에 이번 대상 언어 수를 더하면 하루 상한을 넘는지 (요청 검사와 작업 만들기가 같이 씀)
export const isOverDailyLimit = (recentJobCount: number, targetCount: number) =>
  recentJobCount + targetCount > TRANSLATION_DAILY_LIMIT;

export const checkTranslationRequest = (
  facts: TranslationRequestFacts,
): TranslationErrorCode | null => {
  if (!facts.runnerEnabled) return 'translation_disabled';

  const { post } = facts;

  if (
    !post ||
    post.userId !== facts.requesterId ||
    post.kind !== 'post' ||
    !post.hasOriginal
  ) {
    return 'not_found';
  }

  if (post.bannedAt) return 'post_banned';
  if (facts.userBanned) return 'user_banned';
  if (facts.servicePaused) return 'service_paused';
  if (facts.translatableChars > TRANSLATION_MAX_CHARS) return 'too_long';
  if (isOverDailyLimit(facts.recentJobCount, facts.targetCount)) {
    return 'daily_limit';
  }

  return null;
};

// 화면에 보이는 언어별 번역 상태
// - running: 번역 중 / current: 지금 원문 기준 번역본 공개 중 / outdated: 이전 원문 기준 번역본 공개 중
// - failed: 마지막 요청 실패 / none: 번역본도 요청도 없음
export type TranslationState =
  | 'running'
  | 'current'
  | 'outdated'
  | 'failed'
  | 'none';

export interface TranslationStateView {
  state: TranslationState;
  errorCode: TranslationErrorCode | null;
}

export interface TranslationStateInput {
  // 그 언어의 가장 최근 작업
  job: {
    status: TranslationJobStatus;
    errorCode: TranslationErrorCode | null;
    createdAt: Date;
  } | null;
  // 그 언어의 AI 번역 행
  row: { sourceUpdatedAt: Date | null } | null;
  // 지금 원문의 post.updated_at
  postUpdatedAt: Date;
  now: Date;
}

/**
 * 언어 하나의 번역 상태
 * - 최근 작업이 진행 중이면 running (15분을 넘기면 timed_out 실패로 봄), 실패면 failed
 * - 아니면 번역 행이 지금 원문 기준인지로 current / outdated, 행이 없으면 none
 */
export const resolveTranslationState = ({
  job,
  row,
  postUpdatedAt,
  now,
}: TranslationStateInput): TranslationStateView => {
  if (job && (job.status === 'queued' || job.status === 'running')) {
    return now.getTime() - job.createdAt.getTime() > TRANSLATION_STALE_MS
      ? { state: 'failed', errorCode: 'timed_out' }
      : { state: 'running', errorCode: null };
  }

  if (job?.status === 'failed') {
    return { state: 'failed', errorCode: job.errorCode };
  }

  if (row) {
    const isCurrent =
      row.sourceUpdatedAt?.getTime() === postUpdatedAt.getTime();

    return { state: isCurrent ? 'current' : 'outdated', errorCode: null };
  }

  return { state: 'none', errorCode: null };
};
