'use client';

import { useId, useRef, useState, useTransition, type FormEvent } from 'react';
import Image from 'next/image';
import { msg } from '@lingui/core/macro';
import type { MessageDescriptor } from '@lingui/core';
import { Plural, Trans, useLingui } from '@lingui/react/macro';
import ConfirmDialog from '@/components/shared/confirm-dialog';
import { DROPDOWN_PANEL_CLASS } from '@/components/shared/dropdown-styles';
import Spinner from '@/components/shared/spinner';
import ClarificationCard from '@/components/studio/clarification-card';
import {
  CodeInputButton,
  CodeInputChips,
} from '@/components/studio/code-input-chips';
import GenerationProgress, {
  GENERATION_ERROR_MESSAGES,
} from '@/components/studio/generation-progress';
import PromptEditor, {
  type PromptEditorHandle,
} from '@/components/studio/prompt-editor';
import { useStudio } from '@/components/studio/studio-context';
import StudioMobileNav from '@/components/studio/studio-mobile-nav';
import {
  BRAND_BUTTON_CLASS,
  ICON_BUTTON_CLASS,
} from '@/components/studio/studio-styles';
import { useDropdown } from '@/hooks/use-dropdown';
import { useLocale } from '@/hooks/use-locale';
import { useLocalizedRouter } from '@/hooks/use-localized-router';
import {
  requestDraftGeneration,
  type GenerationQuota,
} from '@/lib/actions/generation';
import type { GenerationJobView } from '@/lib/generation/jobs';
import { parseCodeInputs } from '@/lib/generation/code-input';
import {
  MAX_ACTIVE_GENERATIONS,
  MAX_CODE_INPUT_TOTAL_CHARS,
  MAX_GENERATION_COMMITS,
  MAX_GENERATION_PROMPT_LENGTH,
} from '@/lib/generation/limits';
import { formatQuotaReset } from '@/lib/generation/quota-format';
import { hasSelectionChanged } from '@/lib/studio/comlog-view';
import { shortSha, stripCommitType } from '@/lib/studio/draft-content';
import type { DraftKind, PromptOptions } from '@/lib/studio/options';
import { reportError } from '@/lib/observability/report-error';

// 작성 요청 영역에 바로 보이는 선택한 커밋 수 (나머지는 +N 으로 표시)
const PC_SUMMARY_COUNT = 3;
const MOBILE_SUMMARY_COUNT = 1;

// 이번 주 사용량을 모두 쓴 경우 (초기화 시각이 들어가므로 별도로 보관)
interface QuotaExhaustedNotice {
  resetsAt: string;
}

type Notice =
  | 'no_prompt'
  | 'too_long'
  | 'no_commits'
  | 'too_many_commits'
  | 'too_much_code'
  | 'invalid'
  | 'model_locked'
  | 'busy'
  | 'rate_limited'
  | 'too_many_active'
  | 'github_reauth'
  | 'runner_unavailable'
  | 'not_found'
  | 'quota_unavailable'
  | 'service_paused'
  | 'user_banned'
  | 'error';

// 작성 요청 결과 안내 (빈칸 다듬기 요청도 시간당 제한·인증·서버 연결 안내는 같은 문구를 씀)
export const NOTICE_MESSAGES: Record<Notice, MessageDescriptor> = {
  no_prompt: msg`작성 요청을 입력해주세요.`,
  too_long: msg`작성 요청은 ${MAX_GENERATION_PROMPT_LENGTH}자까지 보낼 수 있습니다.`,
  no_commits: msg`커밋을 하나 이상 선택하거나 코드를 직접 넣어주세요.`,
  too_many_commits: msg`커밋은 한 번에 ${MAX_GENERATION_COMMITS}개까지 선택할 수 있습니다.`,
  too_much_code: msg`직접 입력한 코드는 모두 합쳐 ${MAX_CODE_INPUT_TOTAL_CHARS}자까지 보낼 수 있습니다.`,
  invalid: msg`작성 요청을 보낼 수 없습니다. 입력한 내용을 확인해주세요.`,
  model_locked: msg`이 모델은 현재 등급에서 쓸 수 없습니다.`,
  busy: msg`이 초안은 이미 AI 가 작성하고 있습니다. 끝난 뒤 다시 요청해주세요.`,
  rate_limited: msg`작성 요청이 너무 많습니다. 잠시 후 다시 시도해주세요.`,
  too_many_active: msg`진행 중인 작성이 끝난 뒤 다시 요청해 주세요. (동시에 ${MAX_ACTIVE_GENERATIONS}개까지)`,
  github_reauth: msg`GitHub 인증이 만료되었습니다. 다시 로그인한 뒤 시도해주세요.`,
  runner_unavailable: msg`AI 작성 서버에 연결하지 못했습니다. 잠시 후 다시 시도해주세요.`,
  not_found: msg`초안 또는 저장소를 찾을 수 없습니다. 새로고침 후 다시 시도해주세요.`,
  quota_unavailable: msg`사용량 정보를 불러오지 못했습니다. 잠시 후 다시 시도해 주세요.`,
  service_paused: GENERATION_ERROR_MESSAGES.service_paused,
  user_banned: GENERATION_ERROR_MESSAGES.user_banned,
  error: msg`작성 요청을 보내지 못했습니다. 다시 시도해주세요.`,
};

// 커밋 내역에 아직 불러오지 않은 커밋 (오래된 회차의 반영 커밋 등, 제목을 모름)
const UnloadedCommitLabel = () => (
  <span className="text-ink-faint">
    <Trans>커밋 내역에 아직 불러오지 않은 커밋</Trans>
  </span>
);

// 커밋 선택 버튼 + 선택한 커밋 목록 팝오버 (개별 해제, 모두 해제)
const SelectedCommitsMenu = () => {
  const { t } = useLingui();
  const menuId = useId();
  const { selectedCommits, toggleCommit, clearCommits, setOpenPanel } =
    useStudio();
  const { isOpen, toggle, containerRef, triggerRef, firstItemRef, handleBlur } =
    useDropdown<HTMLButtonElement>();
  const count = selectedCommits.length;

  return (
    <div ref={containerRef} className="relative" onBlur={handleBlur}>
      <button
        ref={triggerRef}
        type="button"
        aria-expanded={isOpen}
        aria-controls={menuId}
        onClick={toggle}
        className="flex h-7 items-center gap-1.5 rounded border border-line px-2 text-[11px] leading-[normal] whitespace-nowrap text-ink"
      >
        <Image
          src="/images/studio/git-commit.svg"
          alt=""
          width={14}
          height={14}
        />
        {count > 0 ? (
          <Plural value={count} other="커밋 #개" />
        ) : (
          <Trans>커밋 선택</Trans>
        )}
        <Image
          src="/images/studio/chevron-down.svg"
          alt=""
          width={12}
          height={12}
        />
      </button>
      {/* 모바일은 사이드바 열기 버튼 뒤(왼쪽에서 약 74px)에서 시작하므로,
          좁은 화면(320px)에서도 작성 요청 상자 오른쪽 끝을 넘지 않게 폭을 제한 */}
      {isOpen && (
        <div
          id={menuId}
          className={`animate-dropup absolute bottom-[calc(100%+6px)] left-0 w-72 max-w-[calc(100vw-90px)] ${DROPDOWN_PANEL_CLASS}`}
        >
          <p className="text-[12px] leading-[1.2] font-bold text-ink">
            <Trans>선택한 커밋</Trans>
          </p>
          <div aria-hidden="true" className="h-px bg-line" />
          {count > 0 ? (
            <ul className="flex max-h-60 flex-col gap-1 overflow-y-auto">
              {selectedCommits.map((commit, index) => {
                const sha = shortSha(commit.sha);

                return (
                  <li
                    key={commit.sha}
                    className="flex shrink-0 items-center gap-2 py-1 text-[11px] leading-[1.5]"
                  >
                    <span className="shrink-0 font-mono text-ink-faint">
                      {sha}
                    </span>
                    <span className="min-w-0 flex-1 truncate text-ink-muted">
                      {commit.subject ?? <UnloadedCommitLabel />}
                    </span>
                    <button
                      ref={index === 0 ? firstItemRef : undefined}
                      type="button"
                      aria-label={t`${sha} 선택 해제`}
                      onClick={() => toggleCommit(commit.sha)}
                      className={`size-6 ${ICON_BUTTON_CLASS}`}
                    >
                      <Image
                        src="/images/studio/chip-x.svg"
                        alt=""
                        width={12}
                        height={12}
                      />
                    </button>
                  </li>
                );
              })}
            </ul>
          ) : (
            <p className="py-1 text-[12px] leading-[1.6] break-keep text-ink-faint">
              <Trans>커밋 내역에서 초안에 쓸 커밋을 선택해주세요.</Trans>
            </p>
          )}
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setOpenPanel('commits')}
              className="h-8 rounded px-3 text-[12px] text-ink-muted hover:bg-surface pc:hidden"
            >
              <Trans>커밋 내역 열기</Trans>
            </button>
            {count > 0 && (
              <button
                type="button"
                onClick={clearCommits}
                className="h-8 rounded px-3 text-[12px] text-danger hover:bg-surface"
              >
                <Trans>모두 해제</Trans>
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  );
};

// 선택한 커밋 요약 (PC 3개, 모바일 1개 + 나머지 개수)
// - 모바일은 부모가 items-start 라 내용 폭만큼 늘어나므로 max-w-full 로 입력창 폭에 묶어 제목을 말줄임
const SelectedCommitsSummary = () => {
  const { selectedCommits } = useStudio();
  const count = selectedCommits.length;

  if (count === 0) {
    return null;
  }

  const pcRest = count - PC_SUMMARY_COUNT;
  const mobileRest = count - MOBILE_SUMMARY_COUNT;

  return (
    <ul className="flex max-w-full min-w-0 items-center gap-2 overflow-hidden text-[11px] leading-[normal] whitespace-nowrap pc:flex-1 pc:flex-wrap pc:gap-x-3 pc:gap-y-1.5">
      {selectedCommits.slice(0, PC_SUMMARY_COUNT).map((commit, index) => (
        <li
          key={commit.sha}
          className={`flex min-w-0 items-center gap-1.75 ${
            index >= MOBILE_SUMMARY_COUNT ? 'max-pc:hidden' : ''
          }`}
        >
          <span className="shrink-0 font-mono text-ink-faint">
            {shortSha(commit.sha)}
          </span>
          <span className="truncate text-ink-muted">
            {commit.subject === null ? (
              <UnloadedCommitLabel />
            ) : (
              stripCommitType(commit.subject)
            )}
          </span>
        </li>
      ))}
      {mobileRest > 0 && (
        <li className="shrink-0 font-mono text-ink-faint pc:hidden">
          +{mobileRest}
        </li>
      )}
      {pcRest > 0 && (
        <li className="hidden shrink-0 font-mono text-ink-faint pc:block">
          <Trans>+{pcRest}개</Trans>
        </li>
      )}
    </ul>
  );
};

interface PromptComposerProps {
  // null 이면 새 초안 (제출하면 초안을 만들고 해당 초안 화면으로 이동)
  draftId: string | null;
  // 초안 종류 (새 초안이면 만들 종류, 이미 있는 초안은 서버에 저장된 종류가 이김)
  draftKind: DraftKind;
  // 이 초안의 최근 완료 작업이 쓴 커밋 (회차는 고른 커밋이 달라지면 보내기 문구가 바뀜)
  appliedShas: string[];
  options: PromptOptions;
  // 새 초안과 함께 저장할 참고 링크 (저장된 초안은 링크를 바로 저장하므로 빈 배열)
  pendingReferenceUrls: string[];
  // 이 초안의 AI 작성 작업 (진행 중이면 제출 잠금)
  job: GenerationJobView | null;
  // 상태 조회로 받은 사용량 (진행 표시의 사용량 초과 안내에 사용)
  quota: GenerationQuota | null;
  isLocked: boolean;
  // 다시 작성하면 사라질 본문이 있는지 (있으면 제출 전에 확인)
  hasBody: () => boolean;
  onJobStarted: (job: GenerationJobView) => void;
  onJobDismiss: () => void;
}

/**
 * 작성 요청 입력 영역
 * - 선택한 커밋, 요청 문구, 기본 옵션을 함께 제출 (⌘/Ctrl + Enter 로도 제출)
 * - 모바일: 왼쪽에 초안 목록 / 커밋 내역 사이드바 여는 버튼
 * - 제출하면 AI 작성 작업을 시작 (새 초안이면 초안을 만들고 그 화면으로 이동해 진행 상태를 이어서 받음)
 * - 작업이 진행 중이면 제출할 수 없고, 진행 단계/실패 사유를 표시
 * - 본문이 있는 초안을 다시 작성하면 본문이 바뀌므로 제출 전에 확인 창을 띄움
 */
const PromptComposer = ({
  draftId,
  draftKind,
  appliedShas,
  options,
  pendingReferenceUrls,
  job,
  quota,
  isLocked,
  hasBody,
  onJobStarted,
  onJobDismiss,
}: PromptComposerProps) => {
  const { t, i18n } = useLingui();
  const locale = useLocale();
  const router = useLocalizedRouter();
  const {
    repository,
    basePath,
    selectedShas,
    selectedCommits,
    codeInputs,
    rememberSentCodeInputs,
  } = useStudio();
  // 회차에 반영한 커밋과 다르게 고르면 그 커밋으로 다시 작성 (보내는 경로는 같음)
  const isReselected =
    draftKind === 'comlog' && hasSelectionChanged(selectedShas, appliedShas);
  const [prompt, setPrompt] = useState('');
  const [notice, setNotice] = useState<Notice | null>(null);
  const [exhausted, setExhausted] = useState<QuotaExhaustedNotice | null>(null);
  const resetsAt = exhausted
    ? formatQuotaReset(new Date(exhausted.resetsAt), locale)
    : '';
  const [isPending, startTransition] = useTransition();
  // 다시 작성 확인 창
  const [isConfirming, setIsConfirming] = useState(false);
  const editorRef = useRef<PromptEditorHandle>(null);
  // 질문에 답하기 전에는 아무것도 작성하지 않으므로 제출 버튼에 작성 중 표시를 하지 않음
  const isAwaitingInput = job?.status === 'awaiting_input';

  // 작성 요청 보내기 (다시 작성 확인 창에서 확인해도 여기로)
  const send = () => {
    setIsConfirming(false);
    setNotice(null);
    setExhausted(null);
    onJobDismiss();
    // 보낸 코드 사본 (되묻기에 답할 때 다시 보냄)
    const sentCodeInputs = [...codeInputs];
    startTransition(async () => {
      try {
        const result = await requestDraftGeneration({
          repositoryId: repository.id,
          draftId,
          prompt,
          options,
          draftKind,
          commitShas: selectedCommits.map(({ sha }) => sha),
          codeInputs: sentCodeInputs,
          referenceLinks: pendingReferenceUrls,
        });

        if (result.status !== 'started') {
          if (result.status === 'quota_exhausted') {
            setExhausted({ resetsAt: result.resetsAt });
            return;
          }

          setNotice(result.status);
          return;
        }

        if (sentCodeInputs.length > 0) {
          rememberSentCodeInputs(result.job.id, sentCodeInputs);
        }

        setPrompt('');
        editorRef.current?.clear();

        if (result.isNewDraft) {
          // 새 초안 화면이 열리면 진행 중인 작업을 이어서 받음
          router.push(`${basePath}/${result.draftId}`);
          return;
        }

        onJobStarted(result.job);
      } catch (error) {
        reportError(error, 'studio.generation.request');
        setNotice('error');
      }
    });
  };

  const submit = () => {
    if (isPending || isLocked) {
      return;
    }

    if (!prompt.trim()) {
      setNotice('no_prompt');
      return;
    }

    // 서식 기호까지 센 Markdown 글 길이 (서버 검증과 같은 기준)
    if (prompt.trim().length > MAX_GENERATION_PROMPT_LENGTH) {
      setNotice('too_long');
      return;
    }

    if (selectedCommits.length === 0 && codeInputs.length === 0) {
      setNotice('no_commits');
      return;
    }

    // 하나씩은 모달에서 확인했으므로 여기서는 합계와 개수 (서버와 같은 기준)
    if (!parseCodeInputs(codeInputs)) {
      setNotice('too_much_code');
      return;
    }

    if (selectedCommits.length > MAX_GENERATION_COMMITS) {
      setNotice('too_many_commits');
      return;
    }

    // 본문이 있는 초안은 다시 작성하기 전에 확인
    if (draftId && hasBody()) {
      setIsConfirming(true);
      return;
    }

    send();
  };

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    submit();
  };

  return (
    <div className="flex shrink-0 items-start gap-2">
      {/* 모바일: 사이드바 열기 버튼 */}
      <StudioMobileNav className="w-9 flex-col items-center" />
      <form
        onSubmit={handleSubmit}
        aria-busy={isPending}
        className="flex min-w-0 flex-1 flex-col gap-3 rounded-md border border-line bg-white p-3 pc:gap-3.5 pc:p-4.5"
      >
        <div className="flex flex-col items-start gap-3 pc:flex-row pc:items-center">
          <span
            aria-hidden="true"
            className="hidden text-[12px] leading-[normal] font-medium whitespace-nowrap text-ink pc:block"
          >
            <Trans>작성 요청</Trans>
          </span>
          <div className="flex items-center gap-2">
            <SelectedCommitsMenu />
            <CodeInputButton />
          </div>
          <SelectedCommitsSummary />
        </div>
        <CodeInputChips />
        <PromptEditor
          ref={editorRef}
          label={t`작성 요청`}
          placeholder={t`선택한 커밋이나 코드로 어떤 글을 쓸지 요청해주세요.`}
          onChange={setPrompt}
          onSubmit={submit}
        />
        {notice && (
          <p
            role="status"
            className="text-[11px] leading-[1.6] break-keep text-danger pc:text-[12px]"
          >
            {i18n._(NOTICE_MESSAGES[notice])}
          </p>
        )}
        {exhausted && (
          <p
            role="status"
            className="text-[11px] leading-[1.6] break-keep text-danger pc:text-[12px]"
          >
            <Trans>
              이번 주 사용 가능한 양을 모두 사용했습니다. {resetsAt}에
              초기화됩니다.
            </Trans>
          </p>
        )}
        {job?.status === 'awaiting_input' ? (
          <ClarificationCard
            job={job}
            onResumed={onJobStarted}
            onCancelled={onJobDismiss}
          />
        ) : (
          job && (
            <GenerationProgress
              job={job}
              quota={quota}
              onDismiss={onJobDismiss}
            />
          )
        )}
        <div className="flex items-center justify-between gap-3">
          <p
            aria-hidden="true"
            className="hidden font-mono text-[11px] leading-[normal] text-ink-faint pc:block"
          >
            ⌘ Enter
          </p>
          <button
            type="submit"
            disabled={isPending || isLocked}
            className={`h-8 min-w-18 pc:h-8.5 ${BRAND_BUTTON_CLASS}`}
          >
            {isPending || (isLocked && !isAwaitingInput) ? (
              <Spinner
                label={
                  isLocked ? (
                    <Trans>AI 가 초안을 작성하는 중...</Trans>
                  ) : (
                    <Trans>작성 요청을 보내는 중...</Trans>
                  )
                }
              />
            ) : (
              <>
                <Image
                  src="/images/studio/arrow-up.svg"
                  alt=""
                  width={16}
                  height={16}
                />
                {isReselected ? (
                  <Trans>고른 커밋으로 다시 작성</Trans>
                ) : (
                  <Trans>제출</Trans>
                )}
              </>
            )}
          </button>
        </div>
      </form>
      {isConfirming && (
        <ConfirmDialog
          title={t`초안을 다시 작성할까요?`}
          description={
            <p>
              <Trans>
                새로 작성하면 지금 본문이 AI 결과로 바뀝니다. 직접 고친 내용도
                사라집니다.
              </Trans>
            </p>
          }
          confirmLabel={t`다시 작성`}
          cancelLabel={<Trans>취소</Trans>}
          isPending={isPending}
          onConfirm={send}
          onClose={() => setIsConfirming(false)}
        />
      )}
    </div>
  );
};

export default PromptComposer;
