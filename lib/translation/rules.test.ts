import { describe, expect, it } from 'vitest';
import {
  TRANSLATION_DAILY_LIMIT,
  TRANSLATION_MAX_CHARS,
  TRANSLATION_STALE_MS,
} from '@/lib/translation/contract';
import {
  checkTranslationRequest,
  isOverDailyLimit,
  getTranslationRunnerKind,
  resolveTranslationState,
  targetLocalesFor,
  type TranslationRequestFacts,
} from '@/lib/translation/rules';

const facts = (
  overrides: Partial<TranslationRequestFacts> = {},
): TranslationRequestFacts => ({
  runnerEnabled: true,
  requesterId: 'u1',
  post: { userId: 'u1', kind: 'post', bannedAt: null, hasOriginal: true },
  userBanned: false,
  servicePaused: false,
  translatableChars: 100,
  recentJobCount: 0,
  targetCount: 1,
  ...overrides,
});

describe('getTranslationRunnerKind', () => {
  it('fake·lambda 만, 나머지는 꺼짐(null)', () => {
    expect(getTranslationRunnerKind('fake')).toBe('fake');
    expect(getTranslationRunnerKind('lambda')).toBe('lambda');
    expect(getTranslationRunnerKind(undefined)).toBeNull();
    expect(getTranslationRunnerKind('')).toBeNull();
    expect(getTranslationRunnerKind('LAMBDA')).toBeNull();
  });
});

describe('targetLocalesFor', () => {
  it('원문 언어를 뺀 지원 언어', () => {
    expect(targetLocalesFor('ko')).toEqual(['en']);
    expect(targetLocalesFor('en')).toEqual(['ko']);
  });
});

describe('checkTranslationRequest', () => {
  it('조건을 모두 만족하면 null', () => {
    expect(checkTranslationRequest(facts())).toBeNull();
  });

  it.each([
    ['translation_disabled', { runnerEnabled: false }],
    ['not_found', { post: null }],
    ['not_found', { requesterId: 'u2' }],
    [
      'not_found',
      {
        post: {
          userId: 'u1',
          kind: 'comlog' as const,
          bannedAt: null,
          hasOriginal: true,
        },
      },
    ],
    [
      'not_found',
      {
        post: {
          userId: 'u1',
          kind: 'post' as const,
          bannedAt: null,
          hasOriginal: false,
        },
      },
    ],
    [
      'post_banned',
      {
        post: {
          userId: 'u1',
          kind: 'post' as const,
          bannedAt: new Date(),
          hasOriginal: true,
        },
      },
    ],
    ['user_banned', { userBanned: true }],
    ['service_paused', { servicePaused: true }],
    ['too_long', { translatableChars: TRANSLATION_MAX_CHARS + 1 }],
    ['daily_limit', { recentJobCount: TRANSLATION_DAILY_LIMIT }],
    [
      'daily_limit',
      { recentJobCount: TRANSLATION_DAILY_LIMIT - 1, targetCount: 2 },
    ],
  ])('%s', (code, overrides) => {
    expect(checkTranslationRequest(facts(overrides))).toBe(code);
  });

  it('번역 꺼짐이 소유 확인보다 먼저 (다른 사람 글이라도 같은 응답)', () => {
    expect(
      checkTranslationRequest(
        facts({ runnerEnabled: false, requesterId: 'u2' }),
      ),
    ).toBe('translation_disabled');
  });

  it('글자 수 상한과 같으면 통과', () => {
    expect(
      checkTranslationRequest(
        facts({ translatableChars: TRANSLATION_MAX_CHARS }),
      ),
    ).toBeNull();
  });
});

describe('isOverDailyLimit', () => {
  it('지난 24시간 작업 수 + 이번 대상 수가 10을 넘으면 true', () => {
    expect(isOverDailyLimit(9, 1)).toBe(false);
    expect(isOverDailyLimit(10, 1)).toBe(true);
    expect(isOverDailyLimit(0, 11)).toBe(true);
  });
});

describe('resolveTranslationState', () => {
  const now = new Date('2026-12-14T10:00:00Z');
  const postUpdatedAt = new Date('2026-12-14T09:00:00Z');
  const job = (
    status: 'queued' | 'running' | 'completed' | 'failed',
    minutesAgo = 1,
    errorCode: 'llm_failed' | null = null,
  ) => ({
    status,
    errorCode,
    createdAt: new Date(now.getTime() - minutesAgo * 60_000),
  });

  it('작업도 번역 행도 없으면 none', () => {
    expect(
      resolveTranslationState({ job: null, row: null, postUpdatedAt, now }),
    ).toEqual({
      state: 'none',
      errorCode: null,
    });
  });

  it('진행 중 작업은 running', () => {
    expect(
      resolveTranslationState({
        job: job('running'),
        row: null,
        postUpdatedAt,
        now,
      }).state,
    ).toBe('running');
    expect(
      resolveTranslationState({
        job: job('queued'),
        row: null,
        postUpdatedAt,
        now,
      }).state,
    ).toBe('running');
  });

  it('제한 시간을 넘긴 진행 중 작업은 timed_out 실패', () => {
    const minutes = TRANSLATION_STALE_MS / 60_000 + 1;

    expect(
      resolveTranslationState({
        job: job('running', minutes),
        row: null,
        postUpdatedAt,
        now,
      }),
    ).toEqual({ state: 'failed', errorCode: 'timed_out' });
  });

  it('마지막 작업이 실패면 failed (사유 포함)', () => {
    expect(
      resolveTranslationState({
        job: job('failed', 1, 'llm_failed'),
        row: { sourceUpdatedAt: postUpdatedAt },
        postUpdatedAt,
        now,
      }),
    ).toEqual({ state: 'failed', errorCode: 'llm_failed' });
  });

  it('번역 행의 원문 시각이 지금 원문과 같으면 current, 다르면 outdated', () => {
    expect(
      resolveTranslationState({
        job: job('completed'),
        row: { sourceUpdatedAt: new Date(postUpdatedAt) },
        postUpdatedAt,
        now,
      }).state,
    ).toBe('current');
    expect(
      resolveTranslationState({
        job: null,
        row: { sourceUpdatedAt: new Date('2026-12-01T00:00:00Z') },
        postUpdatedAt,
        now,
      }).state,
    ).toBe('outdated');
  });
});
