'use client';

import { useId, useState } from 'react';
import Image from 'next/image';
import { Trans, useLingui } from '@lingui/react/macro';
import { ScrollText } from 'lucide-react';
import ConfirmDialog from '@/components/shared/confirm-dialog';
import LocalizedLink from '@/components/shared/localized-link';
import { getDraftStatusLabel } from '@/components/studio/draft-status';
import { ICON_BUTTON_CLASS } from '@/components/studio/studio-styles';
import type { DraftPublishState } from '@/components/studio/publish-state';
import { useDropdown } from '@/hooks/use-dropdown';
import type { DraftStatus } from '@/lib/db/schema';
import type { StudioDraftSummary } from '@/lib/studio/queries';

// 화면에서 바뀐 게시 상태를 목록 항목에 반영 (초안 목록·회차 칸 공통)
export const getDisplayedDraft = (
  draft: StudioDraftSummary,
  publishOverride: DraftPublishState | undefined,
  statusOverride: DraftStatus | undefined,
): StudioDraftSummary => {
  if (!publishOverride && !statusOverride) {
    return draft;
  }

  return {
    ...draft,
    status: statusOverride ?? publishOverride?.status ?? draft.status,
    visibility: publishOverride
      ? (publishOverride.post?.visibility ?? null)
      : draft.visibility,
  };
};

interface DraftItemMenuProps {
  title: string;
  onDelete: () => void;
}

/**
 * 초안 항목의 더보기 메뉴 (삭제)
 * - PC 는 항목에 마우스를 올리거나 키보드 포커스가 있을 때, 모바일은 항상 버튼이 보임
 * - 삭제를 누르면 호출한 쪽이 확인 창을 띄움
 */
const DraftItemMenu = ({ title, onDelete }: DraftItemMenuProps) => {
  const { t } = useLingui();
  const menuId = useId();
  const { isOpen, toggle, containerRef, triggerRef, firstItemRef, handleBlur } =
    useDropdown<HTMLButtonElement>();
  const label = title || t`제목 없는 초안`;

  // 확인 창(dialog)은 닫힐 때 열기 전 포커스로 돌아가므로, 사라질 메뉴 항목 대신 메뉴 버튼에 포커스를 둔 뒤 염
  // (취소해도 키보드 포커스가 초안 항목에 남음)
  const handleDelete = () => {
    triggerRef.current?.focus();
    toggle();
    onDelete();
  };

  return (
    <div
      ref={containerRef}
      onBlur={handleBlur}
      className={`absolute top-3.5 right-3 pc:group-focus-within:opacity-100 pc:group-hover:opacity-100 ${
        isOpen ? '' : 'pc:opacity-0'
      }`}
    >
      <button
        ref={triggerRef}
        type="button"
        aria-label={t`${label} 메뉴`}
        aria-expanded={isOpen}
        aria-controls={menuId}
        onClick={toggle}
        className={`size-6 ${ICON_BUTTON_CLASS} ${isOpen ? 'bg-line/60' : 'hover:bg-line/60'}`}
      >
        <Image
          src="/images/studio/ellipsis.svg"
          alt=""
          width={17}
          height={17}
        />
      </button>
      {isOpen && (
        <div
          id={menuId}
          className="animate-dropdown absolute top-[calc(100%+8px)] right-1 z-20 w-33 rounded border border-line bg-white"
        >
          <button
            ref={firstItemRef}
            type="button"
            onClick={handleDelete}
            className="flex h-11 w-full items-center gap-2.5 rounded px-3.5 text-left text-[13px] leading-[normal] text-danger outline-none hover:bg-surface focus:bg-surface"
          >
            <Image
              src="/images/studio/trash-2.svg"
              alt=""
              width={16}
              height={16}
            />
            <Trans>삭제</Trans>
          </button>
        </div>
      )}
    </div>
  );
};

interface DraftListItemProps {
  draft: StudioDraftSummary;
  title: string;
  href: string;
  isActive: boolean;
  onDelete: () => void;
  // 상태 앞에 붙일 날짜 (회차 목록)
  date?: string;
  // 함께 만든 짝 회차로 가는 주소 (일반 초안에만)
  pairedHref?: string | null;
}

// 초안 목록 한 항목: 제목/상태 링크 + 더보기 메뉴·짝 회차 링크 (링크 안에 링크·버튼을 둘 수 없어 겹쳐 배치)
const DraftListItem = ({
  draft,
  title,
  href,
  isActive,
  onDelete,
  date,
  pairedHref,
}: DraftListItemProps) => {
  const { t, i18n } = useLingui();
  const [isConfirming, setIsConfirming] = useState(false);
  const label = title || t`제목 없는 초안`;
  // 게시글이 있는 초안(게시·임시 라벨)은 지우면 게시글도 함께 사라짐
  const isPublished = draft.visibility !== null;

  return (
    <li className="group relative shrink-0">
      <LocalizedLink
        href={href}
        aria-current={isActive ? 'page' : undefined}
        className={`flex min-h-20.5 flex-col gap-1.75 rounded-[3px] border py-3.5 pr-11 pl-3 ${
          isActive
            ? 'border-line bg-surface pc:border-transparent'
            : 'border-transparent group-focus-within:bg-surface group-hover:bg-surface'
        }`}
      >
        <span
          className={`line-clamp-2 text-[13px] leading-[1.65] wrap-anywhere ${
            title ? 'text-ink' : 'text-ink-faint'
          } ${isActive ? 'font-bold' : ''}`}
        >
          {title || <Trans>제목 없는 초안</Trans>}
        </span>
        <span
          className={`text-[11px] leading-[1.5] text-ink-faint ${pairedHref ? 'pr-12' : ''}`}
        >
          {date && <span className="font-mono">{date} · </span>}
          {i18n._(getDraftStatusLabel(draft.status, draft.visibility))}
          {draft.isAwaitingInput && (
            <span className="text-brand">
              {' · '}
              <Trans>답변 대기</Trans>
            </span>
          )}
        </span>
      </LocalizedLink>
      <DraftItemMenu title={title} onDelete={() => setIsConfirming(true)} />
      {pairedHref && (
        <LocalizedLink
          href={pairedHref}
          aria-label={t`${label} 과 함께 만든 회차 열기`}
          className="absolute right-3 bottom-3 flex items-center gap-1 rounded px-1 py-0.5 text-[11px] leading-[normal] text-ink-faint hover:bg-line/60 hover:text-ink"
        >
          <ScrollText aria-hidden size={12} strokeWidth={2.25} />
          <Trans>회차</Trans>
        </LocalizedLink>
      )}
      {isConfirming && (
        <ConfirmDialog
          title={t`이 초안을 삭제할까요?`}
          description={
            <>
              <Trans>삭제한 초안은 되돌릴 수 없습니다</Trans>
              {isPublished && (
                <>
                  {' '}
                  <Trans>
                    게시글도 함께 삭제되고 공개 주소가 더 이상 열리지 않습니다
                  </Trans>
                </>
              )}
            </>
          }
          confirmLabel={t`삭제`}
          tone="danger"
          onConfirm={() => {
            setIsConfirming(false);
            onDelete();
          }}
          onClose={() => setIsConfirming(false)}
        />
      )}
    </li>
  );
};

export default DraftListItem;
