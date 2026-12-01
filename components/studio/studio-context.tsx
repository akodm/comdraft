'use client';

import {
  createContext,
  useCallback,
  useContext,
  useMemo,
  useState,
  type ReactNode,
} from 'react';
import { useParams, usePathname } from 'next/navigation';
import {
  useCommitHistory,
  type CommitHistory,
} from '@/hooks/use-commit-history';
import {
  useAutoDraftState,
  type AutoDraftState,
} from '@/hooks/use-auto-draft-state';
import {
  useRemovedDrafts,
  type RemovedDrafts,
} from '@/hooks/use-removed-drafts';
import type { DraftPublishState } from '@/components/studio/publish-state';
import type { DraftStatus } from '@/lib/db/schema';
import type { GenerationCodeInput } from '@/lib/generation/contract';
import { getStudioComlogPath, isComlogView } from '@/lib/studio/comlog-view';
import {
  EMPTY_SELECTION,
  enterEntrySelection,
  leaveEntrySelection,
  listSelectedCommits,
  type CommitSelection,
  type SelectedCommit,
} from '@/lib/studio/commit-selection';
import type { DraftKind } from '@/lib/studio/options';
import type {
  StudioDraftSummary,
  StudioRepository,
} from '@/lib/studio/queries';

// 모바일에서 여는 사이드바 (PC 는 항상 보임, comlog 는 회차 화면에서만 있는 회차 칸)
export type StudioPanel = 'drafts' | 'comlog' | 'commits';

interface StudioContextValue extends RemovedDrafts {
  repository: StudioRepository;
  // 스튜디오 기준 경로 (로케일 접두사 제외)
  basePath: string;
  // 프로젝트 소개 경로 (로케일 접두사 제외, 새 회차는 뒤에 /new)
  comlogPath: string;
  // 보고 있는 초안 (새 초안·프로젝트 소개 화면이면 undefined / 종류는 목록에서 찾음)
  activeDraftId: string | undefined;
  activeDraftKind: DraftKind | null;
  // 회차 칸을 보일지 (프로젝트 소개·새 회차 화면이거나 회차를 보고 있을 때)
  isComlogView: boolean;
  commitHistory: CommitHistory;
  // 커밋 목록에 보여 줄 자동 초안 상태 (기준점·자동 대상·제외)
  autoDraft: AutoDraftState;
  selectedShas: ReadonlySet<string>;
  // 선택한 커밋 = 작성 요청에 보낼 커밋 (불러온 것은 커밋 내역 순서, 아직 불러오지 않은 것은 뒤에)
  selectedCommits: SelectedCommit[];
  toggleCommit: (sha: string) => void;
  clearCommits: () => void;
  // 회차를 열 때 그 회차에 반영한 커밋으로 미리 고름 (그 회차를 떠나면 비움)
  preselectEntryCommits: (draftId: string, shas: readonly string[]) => void;
  // 작성 요청에 넣을 직접 입력 코드 (브라우저 메모리에만, 새로고침하면 사라짐)
  codeInputs: GenerationCodeInput[];
  // index 가 null 이면 추가, 아니면 그 자리의 코드를 바꿈
  saveCodeInput: (index: number | null, input: GenerationCodeInput) => void;
  removeCodeInput: (index: number) => void;
  // 작업별로 보낸 코드 사본 (되묻기에 답할 때 다시 보냄, 새로고침하면 사라짐)
  sentCodeInputs: ReadonlyMap<string, GenerationCodeInput[]>;
  rememberSentCodeInputs: (
    jobId: string,
    inputs: GenerationCodeInput[],
  ) => void;
  openPanel: StudioPanel | null;
  setOpenPanel: (panel: StudioPanel | null) => void;
  // 자동 저장으로 바뀐 초안 제목 (화면을 다시 렌더링하지 않고 목록에 반영)
  draftTitles: Readonly<Record<string, string>>;
  setDraftTitle: (draftId: string, title: string) => void;
  // 게시·게시 취소로 바뀐 초안의 게시 상태 (서버에서 받은 값보다 우선)
  draftPublishStates: Readonly<Record<string, DraftPublishState>>;
  setDraftPublishState: (draftId: string, state: DraftPublishState) => void;
  // 자동 저장으로 바뀐 초안 상태 (게시 상태 덮어쓰기보다 나중에 바뀐 값이 우선)
  draftStatuses: Readonly<Record<string, DraftStatus>>;
  setDraftStatus: (draftId: string, status: DraftStatus) => void;
}

const StudioContext = createContext<StudioContextValue | null>(null);

interface StudioProviderProps {
  repository: StudioRepository;
  drafts: StudioDraftSummary[];
  children: ReactNode;
}

/**
 * 초안 작성 스튜디오 상태
 * - 레이아웃에 두어 초안을 옮겨 다녀도 커밋 내역과 선택한 커밋이 유지됨
 * - 모바일 사이드바는 페이지(경로)가 바뀌면 자동으로 닫힘
 */
export const StudioProvider = ({
  repository,
  drafts,
  children,
}: StudioProviderProps) => {
  const pathname = usePathname();
  const { draftId: activeDraftId } = useParams<{ draftId?: string }>();
  const activeDraftKind =
    drafts.find(({ id }) => id === activeDraftId)?.kind ?? null;
  const comlogView = isComlogView(
    pathname,
    activeDraftKind ? { kind: activeDraftKind } : null,
  );
  const commitHistory = useCommitHistory(repository.id, repository.branch);
  const autoDraft = useAutoDraftState(
    repository.id,
    repository.branch,
    activeDraftId,
    comlogView ? 'comlog' : 'post',
  );
  const [selection, setSelection] = useState<CommitSelection>(EMPTY_SELECTION);
  const selectedShas = selection.shas;
  // 연동 브랜치가 바뀌면 고른 커밋을 비움 (다른 브랜치 커밋이 작성 요청에 섞이지 않게)
  const [selectionBranch, setSelectionBranch] = useState(repository.branch);

  if (selectionBranch !== repository.branch) {
    setSelectionBranch(repository.branch);
    setSelection(EMPTY_SELECTION);
  }

  // 반영 커밋으로 미리 고른 회차를 떠나면 비움 (렌더 중에 맞춰 다음 화면이 그 커밋을 보지 않게)
  const leftSelection = leaveEntrySelection(selection, activeDraftId);

  if (leftSelection !== selection) {
    setSelection(leftSelection);
  }
  // 연 시점의 경로를 함께 기억해 경로가 바뀌면 닫힌 상태가 되도록 함
  const [opened, setOpened] = useState<{
    panel: StudioPanel;
    path: string;
  } | null>(null);
  const [draftTitles, setDraftTitles] = useState<Record<string, string>>({});
  const [draftPublishStates, setDraftPublishStates] = useState<
    Record<string, DraftPublishState>
  >({});
  const [draftStatuses, setDraftStatuses] = useState<
    Record<string, DraftStatus>
  >({});
  const removedDrafts = useRemovedDrafts();
  // 직접 입력 코드는 서버나 브라우저 저장소에 두지 않고 이 상태로만 들고 있음
  const [codeInputs, setCodeInputs] = useState<GenerationCodeInput[]>([]);
  const [sentCodeInputs, setSentCodeInputs] = useState<
    ReadonlyMap<string, GenerationCodeInput[]>
  >(() => new Map());

  const saveCodeInput = useCallback(
    (index: number | null, input: GenerationCodeInput) => {
      setCodeInputs((previous) =>
        index === null
          ? [...previous, input]
          : previous.map((item, i) => (i === index ? input : item)),
      );
    },
    [],
  );

  const removeCodeInput = useCallback((index: number) => {
    setCodeInputs((previous) => previous.filter((_, i) => i !== index));
  }, []);

  const rememberSentCodeInputs = useCallback(
    (jobId: string, inputs: GenerationCodeInput[]) => {
      setSentCodeInputs((previous) => new Map(previous).set(jobId, inputs));
    },
    [],
  );

  // 직접 바꿔도 미리 고른 회차는 그대로 기억 (그 회차를 떠나면 비움)
  const toggleCommit = useCallback((sha: string) => {
    setSelection((previous) => {
      const next = new Set(previous.shas);

      if (next.has(sha)) {
        next.delete(sha);
      } else {
        next.add(sha);
      }

      return { ...previous, shas: next };
    });
  }, []);

  const clearCommits = useCallback(
    () => setSelection((previous) => ({ ...previous, shas: new Set() })),
    [],
  );

  const preselectEntryCommits = useCallback(
    (draftId: string, shas: readonly string[]) =>
      setSelection((previous) => enterEntrySelection(previous, draftId, shas)),
    [],
  );

  const setOpenPanel = useCallback(
    (panel: StudioPanel | null) => {
      setOpened(panel ? { panel, path: pathname } : null);
    },
    [pathname],
  );

  const setDraftTitle = useCallback((draftId: string, title: string) => {
    setDraftTitles((previous) =>
      previous[draftId] === title
        ? previous
        : { ...previous, [draftId]: title },
    );
  }, []);

  const setDraftPublishState = useCallback(
    (draftId: string, state: DraftPublishState) => {
      setDraftPublishStates((previous) => ({ ...previous, [draftId]: state }));
      // 게시 결과가 더 나중 값이므로 이전 자동 저장 상태는 버림
      setDraftStatuses((previous) => {
        if (!(draftId in previous)) {
          return previous;
        }

        const rest = { ...previous };

        delete rest[draftId];

        return rest;
      });
    },
    [],
  );

  const setDraftStatus = useCallback((draftId: string, status: DraftStatus) => {
    setDraftStatuses((previous) =>
      previous[draftId] === status
        ? previous
        : { ...previous, [draftId]: status },
    );
  }, []);

  const { commits } = commitHistory;
  const selectedCommits = useMemo(
    () => listSelectedCommits(commits, selectedShas),
    [commits, selectedShas],
  );

  const value = useMemo<StudioContextValue>(
    () => ({
      repository,
      basePath: `/dashboard/repositories/${repository.id}/drafts`,
      comlogPath: getStudioComlogPath(repository.id),
      activeDraftId,
      activeDraftKind,
      isComlogView: comlogView,
      commitHistory,
      autoDraft,
      selectedShas,
      selectedCommits,
      toggleCommit,
      clearCommits,
      preselectEntryCommits,
      codeInputs,
      saveCodeInput,
      removeCodeInput,
      sentCodeInputs,
      rememberSentCodeInputs,
      openPanel: opened?.path === pathname ? opened.panel : null,
      setOpenPanel,
      draftTitles,
      setDraftTitle,
      draftPublishStates,
      setDraftPublishState,
      draftStatuses,
      setDraftStatus,
      ...removedDrafts,
    }),
    [
      repository,
      activeDraftId,
      activeDraftKind,
      comlogView,
      commitHistory,
      autoDraft,
      selectedShas,
      selectedCommits,
      toggleCommit,
      clearCommits,
      preselectEntryCommits,
      codeInputs,
      saveCodeInput,
      removeCodeInput,
      sentCodeInputs,
      rememberSentCodeInputs,
      opened,
      pathname,
      setOpenPanel,
      draftTitles,
      setDraftTitle,
      draftPublishStates,
      setDraftPublishState,
      draftStatuses,
      setDraftStatus,
      removedDrafts,
    ],
  );

  return (
    <StudioContext.Provider value={value}>{children}</StudioContext.Provider>
  );
};

export const useStudio = () => {
  const context = useContext(StudioContext);

  if (!context) {
    throw new Error('useStudio 는 StudioProvider 안에서만 사용할 수 있습니다.');
  }

  return context;
};
