'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { msg } from '@lingui/core/macro';
import type { MessageDescriptor } from '@lingui/core';
import { Trans, useLingui } from '@lingui/react/macro';
import { Languages, LoaderCircle, RotateCw } from 'lucide-react';
import LocalizedLink from '@/components/shared/localized-link';
import {
  readTranslationStatus,
  requestTranslation,
} from '@/lib/actions/translation';
import { LOCALE_LABELS } from '@/lib/i18n/config';
import { reportError } from '@/lib/observability/report-error';
import { getPostPath } from '@/lib/posts/post-path';
import type { PublishTranslationOutcome } from '@/lib/translation/after-publish';
import type { TranslationErrorCode } from '@/lib/translation/contract';
import type { PostTranslationStatus } from '@/lib/translation/request';

// 진행 중일 때 상태를 다시 읽는 간격
const POLL_MS = 5000;

const ERROR_MESSAGES: Record<TranslationErrorCode, MessageDescriptor> = {
  translation_disabled: msg`지금은 번역 기능을 쓸 수 없습니다`,
  not_found: msg`번역할 글을 찾을 수 없습니다`,
  post_banned: msg`임시 조치된 글은 번역할 수 없습니다`,
  user_banned: msg`이용이 제한된 계정은 번역을 요청할 수 없습니다`,
  service_paused: msg`AI 기능이 잠시 중지돼 있어 번역을 요청할 수 없습니다`,
  too_long: msg`글이 길어 번역할 수 없습니다 (코드 제외 30,000자까지)`,
  daily_limit: msg`오늘 번역 요청 횟수(10회)를 모두 썼습니다`,
  superseded: msg`새 번역 요청으로 대체됐습니다`,
  runner_unavailable: msg`번역을 시작하지 못했습니다`,
  timed_out: msg`번역 시간이 초과됐습니다`,
  source_changed: msg`번역하는 동안 원문이 다시 게시됐습니다`,
  invalid_output: msg`번역 결과가 원문 구조와 맞지 않았습니다`,
  llm_failed: msg`AI 번역에 실패했습니다`,
};

// 게시 직후 결과 (어느 글의 결과인지 함께)
export interface TranslationOutcomeEvent {
  postId: string;
  outcome: PublishTranslationOutcome;
}

interface TranslationStatusProps {
  // 게시된 일반 글 id (게시 전이거나 회차면 null)
  postId: string | null;
  // 번역 기능을 쓸 수 있는 초안
  enabled: boolean;
  lastOutcome: TranslationOutcomeEvent | null;
}

/**
 * 편집기 툴바 아래 번역 상태 한 줄 (게시된 일반 글만)
 * - 언어별: 번역 중(5초마다 다시 읽음) / 공개 중(보기 링크) / 이전 원문 기준·실패(다시 요청)
 * - 게시나 다시 요청이 거절되면 사유를 보임
 */
const TranslationStatus = ({
  postId,
  enabled,
  lastOutcome,
}: TranslationStatusProps) => {
  const { i18n } = useLingui();
  const [statuses, setStatuses] = useState<PostTranslationStatus[]>([]);
  const [rejection, setRejection] = useState<TranslationErrorCode | null>(null);
  const [isPending, setIsPending] = useState(false);
  // 읽기를 마칠 때마다 늘림 (실패해도 늘려 진행 중이면 다음 읽기를 다시 예약)
  const [loadCount, setLoadCount] = useState(0);
  // 지금 보고 있는 글 (다른 글로 바뀐 뒤 늦게 온 이전 글의 응답은 버림)
  const currentPostId = useRef(postId);
  const isActive = enabled && postId !== null;

  useEffect(() => {
    currentPostId.current = postId;
  }, [postId]);

  const load = useCallback(async () => {
    if (!postId) return;

    try {
      const next = await readTranslationStatus(postId);

      if (currentPostId.current === postId) {
        setStatuses(next ?? []);
      }
    } catch (error) {
      reportError(error, 'studio.translation-status');
    } finally {
      if (currentPostId.current === postId) {
        setLoadCount((count) => count + 1);
      }
    }
  }, [postId]);

  // 글이 바뀌면 상태를 새로 읽음
  useEffect(() => {
    setRejection(null);
    setStatuses([]);

    if (isActive) {
      void load();
    }
  }, [isActive, load]);

  // 게시 직후 결과: 거절이면 사유, 요청됐으면 다시 읽음
  useEffect(() => {
    if (!isActive || !lastOutcome || lastOutcome.postId !== postId) return;

    if (lastOutcome.outcome === 'requested') {
      setRejection(null);
      void load();
    } else if (lastOutcome.outcome !== null) {
      setRejection(lastOutcome.outcome);
    }
  }, [isActive, lastOutcome, postId, load]);

  const isRunning = statuses.some((status) => status.state === 'running');

  // 진행 중이면 읽기를 마칠 때마다 잠시 뒤 다시 읽음 (읽기가 실패해도 이어서)
  useEffect(() => {
    if (!isActive || !isRunning) return;

    const timer = setTimeout(() => void load(), POLL_MS);

    return () => clearTimeout(timer);
  }, [isActive, isRunning, loadCount, load]);

  const retry = async () => {
    if (!postId || isPending) return;

    setIsPending(true);

    try {
      const result = await requestTranslation(postId);

      setRejection(result.status === 'rejected' ? result.code : null);
      await load();
    } catch (error) {
      reportError(error, 'studio.translation-retry');
      setRejection('runner_unavailable');
    } finally {
      setIsPending(false);
    }
  };

  const visible = statuses.filter((status) => status.state !== 'none');

  if (!isActive || (visible.length === 0 && !rejection)) {
    return null;
  }

  const retryButton = (
    <button
      type="button"
      onClick={() => void retry()}
      disabled={isPending || isRunning}
      className="inline-flex items-center gap-1 font-medium text-brand underline-offset-2 hover:underline disabled:text-ink-subtle disabled:no-underline"
    >
      <RotateCw aria-hidden className="size-3" />
      <Trans>다시 번역</Trans>
    </button>
  );

  return (
    <div
      aria-live="polite"
      className="flex flex-col gap-1 border-b border-line bg-surface px-3 py-2 text-[12px] leading-[normal] text-ink-faint pc:px-6"
    >
      {visible.map(({ locale, state, errorCode }) => {
        const language = LOCALE_LABELS[locale];

        return (
          <p
            key={locale}
            className="flex flex-wrap items-center gap-x-2 gap-y-1"
          >
            {state === 'running' ? (
              <LoaderCircle aria-hidden className="size-3.5 animate-spin" />
            ) : (
              <Languages aria-hidden className="size-3.5" />
            )}
            {state === 'running' && (
              <Trans>
                {language} 번역 중입니다. 끝나면 자동으로 공개됩니다
              </Trans>
            )}
            {state === 'current' && (
              <Trans>{language} 번역본이 공개돼 있습니다</Trans>
            )}
            {state === 'outdated' && (
              <Trans>{language} 번역본은 이전 원문 기준입니다</Trans>
            )}
            {state === 'failed' && (
              <span className="text-danger">
                <Trans>{language} 번역에 실패했습니다</Trans>
                {errorCode && ` (${i18n._(ERROR_MESSAGES[errorCode])})`}
              </span>
            )}
            {(state === 'current' || state === 'outdated') && postId && (
              <LocalizedLink
                href={getPostPath({ id: postId, slug: '' })}
                locale={locale}
                className="font-medium text-brand underline-offset-2 hover:underline"
              >
                <Trans>보기</Trans>
              </LocalizedLink>
            )}
            {(state === 'outdated' || state === 'failed') && retryButton}
          </p>
        );
      })}
      {rejection && (
        <p
          role="alert"
          className="flex flex-wrap items-center gap-x-2 text-danger"
        >
          <Trans>
            번역을 요청하지 못했습니다: {i18n._(ERROR_MESSAGES[rejection])}
          </Trans>
          {visible.length === 0 && retryButton}
        </p>
      )}
    </div>
  );
};

export default TranslationStatus;
