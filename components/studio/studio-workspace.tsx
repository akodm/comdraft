'use client';

import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from 'react';
import type { Editor } from '@tiptap/react';
import { Trans } from '@lingui/react/macro';
import DraftEditor from '@/components/studio/draft-editor';
import EntryCommitSummary from '@/components/studio/entry-commit-summary';
import QuotaExhaustedBanner from '@/components/studio/quota-exhausted-banner';
import PromptComposer from '@/components/studio/prompt-composer';
import PromptOptions from '@/components/studio/prompt-options';
import ReferenceLinks from '@/components/studio/reference-links';
import { useStudio } from '@/components/studio/studio-context';
import { PC_MEDIA_QUERY } from '@/components/studio/studio-styles';
import { useGenerationJob } from '@/hooks/use-generation-job';
import { useLocalizedRouter } from '@/hooks/use-localized-router';
import { useReferenceLinks } from '@/hooks/use-reference-links';
import { hasDraftBody } from '@/lib/studio/draft-blank';
import {
  DEFAULT_PROMPT_OPTIONS,
  fitOptionsToKind,
  type DraftKind,
  type PromptOptions as PromptOptionsValue,
} from '@/lib/studio/options';
import type { GenerationModel } from '@/lib/generation/contract';
import type { StudioDraft } from '@/lib/studio/queries';

interface StudioWorkspaceProps {
  // null 이면 새 초안 화면
  draft: StudioDraft | null;
  // 새 초안 화면에서 만들 초안 종류 (새 회차 화면은 comlog, 기본은 일반 글)
  newDraftKind?: DraftKind;
  // 사용자 등급에서 고를 수 있는 모델 (모델 선택 화면에서 사용)
  allowedModels: GenerationModel[];
  // 회차 작성 화면에서 프리셋이 비었거나 짧으면 품질 안내를 보임 (막지는 않음)
  recommendPreset?: boolean;
}

/**
 * 스튜디오 오른쪽 작업 영역: 초안 편집기 + 기본 옵션 + 작성 요청
 * - PC: 화면 높이에 맞추고 편집기 본문만 스크롤, 옵션과 작성 요청은 아래에 고정
 * - 모바일: 편집기 → 작성 요청 순서로 페이지 전체가 스크롤
 *   (내용이 짧으면 편집기가 남는 높이를 채워 화면 아래에 빈 공간이 생기지 않음)
 * - 기본 옵션은 작성 요청 바로 위에 겹쳐 띄움: 펼치고 접어도 편집기와 작성 요청이 움직이지 않고,
 *   대신 패널 높이만큼 편집기 아래에 여백을 둬 마지막 줄이 패널에 가리지 않게 함
 */
const StudioWorkspace = ({
  draft,
  newDraftKind = 'post',
  allowedModels,
  recommendPreset = false,
}: StudioWorkspaceProps) => {
  const { repository, autoDraft, preselectEntryCommits } = useStudio();
  const router = useLocalizedRouter();
  const draftKind = draft?.kind ?? newDraftKind;
  // AI 작업: 초안 작성이 진행 중(또는 결과 반영 전)이면 편집기/참고 링크/제출 잠금,
  // 결과가 반영되면 화면을 다시 불러와 새 본문을 편집기에 표시 (커밋 목록의 "적용됨" 표시도 다시 읽음)
  // 빈칸 채우기는 그 빈칸만 막고, 결과는 편집기가 그 빈칸에 넣음
  const { refresh: refreshAutoDraft } = autoDraft;
  const handleApplied = useCallback(() => {
    router.refresh();
    void refreshAutoDraft();
  }, [router, refreshAutoDraft]);
  const generation = useGenerationJob({
    initialJob: draft?.resumableJob ?? null,
    onApplied: handleApplied,
    onAwaitingInput: router.refresh,
  });
  // 회차에 반영한 커밋 (바뀔 때만 다시 고르도록 문자열 키로 비교)
  const entryId = draft?.kind === 'comlog' ? draft.id : null;
  const appliedKey = entryId ? (draft?.appliedShas.join(',') ?? '') : '';

  // 회차를 열면(또는 다시 작성한 결과가 반영되면) 그 회차에 반영한 커밋을 고른 상태로 시작
  // - 반영한 커밋이 없으면(작성 전·작성 중) 고른 커밋을 그대로 두고, 회차를 떠나면 레이아웃이 비움
  useEffect(() => {
    if (entryId && appliedKey) {
      preselectEntryCommits(entryId, appliedKey.split(','));
    }
  }, [entryId, appliedKey, preselectEntryCommits]);
  // 작성 요청 영역의 진행 상태·실패 안내는 초안 작성 작업만 (빈칸 채우기 안내는 그 빈칸에)
  const draftJob = generation.job?.kind === 'draft' ? generation.job : null;
  const editorRef = useRef<Editor | null>(null);
  // 다시 작성하면 사라질 본문이 있는지 (편집기의 지금 내용 기준)
  const hasBody = () =>
    hasDraftBody(editorRef.current?.getJSON() ?? draft?.content ?? null);
  // 초안의 마지막 작성 요청 옵션으로 시작
  // 회차는 유형·길이를 고정 값으로, 일반 글에 남은 worklog 는 고를 수 있는 값으로 맞춰 시작
  const [options, setOptions] = useState<PromptOptionsValue>(() =>
    fitOptionsToKind(draftKind, draft?.promptOptions ?? DEFAULT_PROMPT_OPTIONS),
  );
  const referenceLinks = useReferenceLinks(
    repository.id,
    draft?.id ?? null,
    draft?.referenceLinks ?? [],
  );
  const optionsRef = useRef<HTMLElement>(null);
  // 기본 옵션 패널 높이 (펼침/접힘, 줄바꿈이 바뀌면 다시 잼)
  const [optionsHeight, setOptionsHeight] = useState(0);
  const editorScrollRef = useRef<HTMLDivElement>(null);
  const bottomAreaRef = useRef<HTMLDivElement>(null);
  // 직전에 반영한 패널 높이 (처음 잰 값은 화면을 그린 직후라 스크롤을 맞추지 않음)
  const previousHeightRef = useRef<number | null>(null);

  useEffect(() => {
    const panel = optionsRef.current;

    if (!panel) {
      return;
    }

    const observer = new ResizeObserver(([entry]) => {
      const height = entry?.borderBoxSize[0]?.blockSize ?? panel.offsetHeight;

      setOptionsHeight(Math.ceil(height));
    });

    // 첫 값은 바로 재고, 이후 변화는 ResizeObserver 로 반영
    setOptionsHeight(Math.ceil(panel.getBoundingClientRect().height));
    observer.observe(panel);

    return () => observer.disconnect();
  }, []);

  /**
   * 패널을 펼치거나 접어 편집기 아래 여백이 바뀔 때 보던 위치 유지 (화면에 그리기 전에 처리)
   * - 모바일: 페이지 전체가 스크롤되므로, 작성 요청이 화면에 보이고 있었다면 늘어난/줄어든 만큼 스크롤해
   *   작성 요청이 화면에서 움직이지 않게 함 (본문 마지막 줄은 여백 덕분에 패널 위에 남음)
   * - PC: 편집기 본문만 스크롤되므로, 맨 아래까지 내려 보고 있었다면 맨 아래에 그대로 붙여 둠
   */
  useLayoutEffect(() => {
    const previousHeight = previousHeightRef.current;

    previousHeightRef.current = optionsHeight;

    if (previousHeight === null || previousHeight === 0) {
      return;
    }

    const delta = optionsHeight - previousHeight;

    if (delta === 0) {
      return;
    }

    if (window.matchMedia(PC_MEDIA_QUERY).matches) {
      const scroller = editorScrollRef.current;

      if (!scroller) {
        return;
      }

      const previousScrollHeight = scroller.scrollHeight - delta;
      const wasAtBottom =
        scroller.scrollTop + scroller.clientHeight >= previousScrollHeight - 2;

      if (wasAtBottom) {
        scroller.scrollTop = scroller.scrollHeight;
      }

      return;
    }

    const bottomArea = bottomAreaRef.current;

    if (!bottomArea) {
      return;
    }

    const previousTop = bottomArea.getBoundingClientRect().top - delta;

    if (previousTop < window.innerHeight) {
      window.scrollBy(0, delta);
    }
  }, [optionsHeight]);

  return (
    <div className="flex flex-1 flex-col items-center px-4 pt-4 pb-4 pc:h-dvh pc:flex-none pc:px-10 pc:pt-7">
      <div className="flex w-full max-w-7xl flex-1 flex-col gap-3 pc:min-h-0">
        {generation.exhaustedQuota && (
          <QuotaExhaustedBanner
            resetsAtIso={generation.exhaustedQuota.resetsAt}
            onDismiss={generation.dismissExhaustedNotice}
          />
        )}
        {draft?.kind === 'comlog' && (
          <EntryCommitSummary appliedShas={draft.appliedShas} />
        )}
        <DraftEditor
          repositoryId={repository.id}
          draft={draft}
          bottomInset={optionsHeight}
          scrollAreaRef={editorScrollRef}
          isLocked={generation.isLocked}
          job={generation.job}
          quota={generation.quota}
          fillResult={generation.fillResult}
          onFillStarted={generation.start}
          onFillDone={generation.markFillDone}
          editorRef={editorRef}
        />
        <div ref={bottomAreaRef} className="relative shrink-0">
          {/* 편집기와 작성 요청 사이 간격(12px)을 그대로 두고 작성 요청 위에 겹쳐 띄움 */}
          <PromptOptions
            ref={optionsRef}
            value={options}
            onChange={setOptions}
            allowedModels={allowedModels}
            draftKind={draftKind}
            className="absolute inset-x-0 bottom-full z-10 mb-3"
          >
            <ReferenceLinks
              links={referenceLinks.links}
              onAdd={referenceLinks.add}
              onRemove={referenceLinks.remove}
              isLocked={generation.isLocked}
            />
          </PromptOptions>
          <PromptComposer
            draftId={draft?.id ?? null}
            draftKind={draftKind}
            appliedShas={draft?.appliedShas ?? []}
            options={options}
            pendingReferenceUrls={
              draft ? [] : referenceLinks.links.map(({ url }) => url)
            }
            job={draftJob}
            quota={generation.quota}
            isLocked={generation.isLocked}
            hasBody={hasBody}
            onJobStarted={generation.start}
            onJobDismiss={generation.dismiss}
          />
          {recommendPreset && draftKind === 'comlog' && (
            <p
              role="status"
              className="mt-2 text-[12px] leading-[1.6] break-keep text-ink-muted"
            >
              <Trans>
                프리셋에 프로젝트 개요와 목적을 적어 두면 회차 품질이 좋아져요.
                저장소 설정의 자동 초안 프리셋에서 적을 수 있습니다.
              </Trans>
            </p>
          )}
        </div>
      </div>
    </div>
  );
};

export default StudioWorkspace;
