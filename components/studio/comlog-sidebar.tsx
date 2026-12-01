'use client';

import { useId, type CSSProperties } from 'react';
import Image from 'next/image';
import { usePathname } from 'next/navigation';
import { msg } from '@lingui/core/macro';
import type { MessageDescriptor } from '@lingui/core';
import { Plural, Trans, useLingui } from '@lingui/react/macro';
import {
  ClockAlert,
  FileText,
  PanelLeftClose,
  PanelLeftOpen,
  Plus,
} from 'lucide-react';
import LocalizedLink from '@/components/shared/localized-link';
import DraftListItem, {
  getDisplayedDraft,
} from '@/components/studio/draft-list-item';
import { useStudio } from '@/components/studio/studio-context';
import {
  getSidebarClass,
  ICON_BUTTON_CLASS,
  THIN_SCROLL_CLASS,
} from '@/components/studio/studio-styles';
import { useDraftDeletion } from '@/hooks/use-draft-deletion';
import { useLocale } from '@/hooks/use-locale';
import { useSidebarCollapsed } from '@/hooks/use-sidebar-width';
import { formatDate } from '@/lib/dashboard/format';
import type { StudioComlog, StudioDraftSummary } from '@/lib/studio/queries';

// PC 회차 칸 너비 (초안 목록·커밋 내역과 함께 1320px 에서도 편집 영역이 남도록 고정, 접으면 버튼만)
const COMLOG_SIDEBAR_WIDTH = { expanded: 240, collapsed: 48 } as const;

// comlog 항목의 프로젝트 상태 문구 (숨김 → 꺼짐 → 진행 상태 순으로 먼저 알릴 것)
export const getComlogStateLabel = (
  comlog: StudioComlog,
): MessageDescriptor => {
  if (comlog.isHidden) return msg`숨김`;
  if (!comlog.enabled) return msg`꺼짐`;

  return comlog.status === 'completed' ? msg`완료` : msg`진행 중`;
};

interface ComlogDraftItemProps {
  comlog: StudioComlog;
  entryCount: number;
}

/**
 * 초안 목록 맨 위 comlog 항목: 이름, 회차 수, 프로젝트 상태
 * - 누르면 프로젝트 소개 화면으로 가고 회차 칸이 나타남
 */
export const ComlogDraftItem = ({
  comlog,
  entryCount,
}: ComlogDraftItemProps) => {
  const { i18n } = useLingui();
  const { comlogPath, isComlogView } = useStudio();

  return (
    <LocalizedLink
      href={comlogPath}
      aria-current={isComlogView ? 'page' : undefined}
      className={`flex shrink-0 flex-col gap-1.75 rounded-[3px] border py-3.5 pr-3 pl-3 ${
        isComlogView
          ? 'border-line bg-surface pc:border-transparent'
          : 'border-transparent hover:bg-surface focus-visible:bg-surface'
      }`}
    >
      <span
        className={`flex items-center gap-1.5 font-mono text-[13px] leading-[normal] text-ink ${
          isComlogView ? 'font-bold' : ''
        }`}
      >
        <FileText aria-hidden size={14} strokeWidth={2.25} />
        comlog
      </span>
      <span className="text-[11px] leading-[1.5] text-ink-faint">
        <Plural value={entryCount} one="회차 #개" other="회차 #개" />
        {' · '}
        {i18n._(getComlogStateLabel(comlog))}
      </span>
    </LocalizedLink>
  );
};

// 회차 칸 맨 위 밀린 커밋 안내 (N 이 0 이면 보이지 않음)
const BacklogNotice = ({ count }: { count: number }) => (
  <p
    role="status"
    className="flex gap-2 rounded-md bg-surface px-3 py-2.5 text-[12px] leading-[1.6] break-keep text-ink-muted"
  >
    <ClockAlert
      aria-hidden
      size={14}
      strokeWidth={2.25}
      className="mt-0.75 shrink-0"
    />
    <span>
      <Trans>
        할당량 때문에 기록하지 못한 커밋 {count}개. 커밋 내역에서 골라 새 회차로
        기록할 수 있어요.
      </Trans>
    </span>
  </p>
);

interface ComlogSidebarProps {
  // 회차 초안 (최신순, 삭제한 초안 포함: 여기서 숨김)
  entries: StudioDraftSummary[];
  // 모바일에서 열려 있는지 (PC 는 회차 화면이면 항상 보임)
  isOpen: boolean;
}

/**
 * 회차 칸 (초안 목록과 커밋 내역 사이): 밀린 커밋 안내, 프로젝트 소개, 회차 목록(최신순), 새 회차
 * - PC 는 접어서 버튼만 남길 수 있고(브라우저에 기억), 모바일은 다른 사이드바처럼 서랍
 * - comlog 가 꺼져 있으면 회차 열람만 (새 회차 없음)
 */
const ComlogSidebar = ({ entries, isOpen }: ComlogSidebarProps) => {
  const { t } = useLingui();
  const locale = useLocale();
  const pathname = usePathname();
  const listLabelId = useId();
  const {
    repository,
    basePath,
    comlogPath,
    activeDraftId,
    setOpenPanel,
    draftTitles,
    draftPublishStates,
    draftStatuses,
    removedDraftIds,
  } = useStudio();
  const { comlog } = repository;
  const visibleEntries = entries.filter(({ id }) => !removedDraftIds.has(id));
  const { removeDraft, error: deleteError } = useDraftDeletion(
    visibleEntries,
    activeDraftId,
    comlogPath,
  );
  const { collapsed, setCollapsed } = useSidebarCollapsed('comlog');
  const newEntryPath = `${comlogPath}/new`;
  const isIntroActive = pathname.endsWith(comlogPath);
  const isNewEntryActive = pathname.endsWith(newEntryPath);
  const width = collapsed
    ? COMLOG_SIDEBAR_WIDTH.collapsed
    : COMLOG_SIDEBAR_WIDTH.expanded;

  return (
    <aside
      aria-label={t`comlog 회차`}
      // 초안 목록과 커밋 내역 사이 순서로 들어옴
      className={`w-68 pc:[--sidebar-delay:45ms] ${getSidebarClass(isOpen)}`}
      style={{ '--sidebar-width': `${width}px` } as CSSProperties}
    >
      {/* PC 접힘: 펼치기 버튼만 */}
      {collapsed && (
        <div className="hidden justify-center pt-5 pc:flex">
          <button
            type="button"
            aria-label={t`회차 칸 펼치기`}
            aria-expanded={false}
            onClick={() => setCollapsed(false)}
            className={`size-8 text-ink-muted ${ICON_BUTTON_CLASS}`}
          >
            <PanelLeftOpen aria-hidden size={17} strokeWidth={2.25} />
          </button>
        </div>
      )}
      <div
        className={`flex min-h-0 flex-1 flex-col ${collapsed ? 'pc:hidden' : ''}`}
      >
        <div className="flex h-16 shrink-0 items-center justify-between gap-2 pr-3 pl-5 pc:h-auto pc:pt-6 pc:pb-4">
          <h2 className="font-mono text-[14px] leading-[normal] font-bold text-ink">
            comlog
          </h2>
          <button
            type="button"
            aria-label={t`회차 칸 접기`}
            aria-expanded
            onClick={() => setCollapsed(true)}
            className={`hidden size-8 text-ink-muted pc:flex ${ICON_BUTTON_CLASS}`}
          >
            <PanelLeftClose aria-hidden size={17} strokeWidth={2.25} />
          </button>
          <button
            type="button"
            aria-label={t`회차 목록 닫기`}
            onClick={() => setOpenPanel(null)}
            className={`size-7 pc:hidden ${ICON_BUTTON_CLASS}`}
          >
            <Image
              src="/images/studio/close-18.svg"
              alt=""
              width={18}
              height={18}
            />
          </button>
        </div>
        <div className="flex shrink-0 flex-col gap-2 px-3 pb-3">
          {comlog && comlog.openBacklogCount > 0 && (
            <BacklogNotice count={comlog.openBacklogCount} />
          )}
          {comlog && !comlog.enabled && (
            <p className="px-3 text-[12px] leading-[1.6] break-keep text-ink-faint">
              <Trans>
                comlog 가 꺼져 있어 회차를 볼 수만 있습니다. 저장소 설정에서
                다시 켤 수 있어요.
              </Trans>
            </p>
          )}
          {comlog && (
            <LocalizedLink
              href={comlogPath}
              aria-current={isIntroActive ? 'page' : undefined}
              className={`flex h-10 items-center rounded-[3px] px-3 text-[13px] leading-[normal] text-ink ${
                isIntroActive
                  ? 'bg-surface font-bold'
                  : 'hover:bg-surface focus-visible:bg-surface'
              }`}
            >
              <Trans>프로젝트 소개</Trans>
            </LocalizedLink>
          )}
        </div>
        <nav
          aria-labelledby={listLabelId}
          className="flex min-h-0 flex-1 flex-col gap-3 border-t border-line pt-3 pr-4 pl-3"
        >
          <p
            id={listLabelId}
            className="flex items-center gap-1.5 px-3 text-[11px] leading-[normal] text-ink-faint"
          >
            <Trans>회차</Trans>
            <span className="font-mono">{visibleEntries.length}</span>
          </p>
          {deleteError && (
            <p
              role="alert"
              className="px-3 text-[12px] leading-[1.6] break-keep text-danger"
            >
              {deleteError === 'locked' ? (
                <Trans>
                  AI 가 작성 중인 회차는 작성이 끝난 뒤 삭제할 수 있습니다.
                </Trans>
              ) : (
                <Trans>회차를 삭제하지 못했습니다. 다시 시도해주세요.</Trans>
              )}
            </p>
          )}
          <ul
            className={`-mr-3 flex min-h-0 flex-1 flex-col gap-1 pr-2 pb-3 ${THIN_SCROLL_CLASS}`}
          >
            {visibleEntries.map((entry) => (
              <DraftListItem
                key={entry.id}
                draft={getDisplayedDraft(
                  entry,
                  draftPublishStates[entry.id],
                  draftStatuses[entry.id],
                )}
                title={draftTitles[entry.id] ?? entry.title}
                href={`${basePath}/${entry.id}`}
                isActive={entry.id === activeDraftId}
                date={formatDate(entry.createdAt, locale)}
                onDelete={() => void removeDraft(entry.id)}
              />
            ))}
            {visibleEntries.length === 0 && (
              <li className="px-3 text-[12px] leading-[1.6] break-keep text-ink-faint">
                <Trans>아직 회차가 없습니다.</Trans>
              </li>
            )}
          </ul>
        </nav>
        {comlog?.enabled && (
          <div className="border-t border-line p-3">
            <LocalizedLink
              href={newEntryPath}
              aria-current={isNewEntryActive ? 'page' : undefined}
              className={`flex h-10 items-center justify-center gap-2 rounded border text-[13px] leading-[normal] font-medium text-ink ${
                isNewEntryActive
                  ? 'border-ink-faint bg-surface'
                  : 'border-line bg-white hover:bg-surface'
              }`}
            >
              <Plus aria-hidden size={16} strokeWidth={2.25} />
              <Trans>새 회차</Trans>
            </LocalizedLink>
          </div>
        )}
      </div>
    </aside>
  );
};

export default ComlogSidebar;
