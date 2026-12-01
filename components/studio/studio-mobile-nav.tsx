'use client';

import Image from 'next/image';
import { useLingui } from '@lingui/react/macro';
import { ScrollText } from 'lucide-react';
import { useStudio } from '@/components/studio/studio-context';
import { ICON_BUTTON_CLASS } from '@/components/studio/studio-styles';

/**
 * 모바일에서 사이드바(초안 목록 / 회차 / 커밋 내역)를 여는 버튼 묶음 (PC 는 숨김)
 * - 회차 버튼은 회차 칸이 있는 화면(프로젝트 소개·새 회차·회차)에서만 보임
 */
const StudioMobileNav = ({ className = '' }: { className?: string }) => {
  const { t } = useLingui();
  const { setOpenPanel, isComlogView } = useStudio();

  return (
    <div className={`flex shrink-0 gap-2 pc:hidden ${className}`}>
      <button
        type="button"
        aria-label={t`초안 목록 열기`}
        onClick={() => setOpenPanel('drafts')}
        className={`size-9 ${ICON_BUTTON_CLASS}`}
      >
        <Image src="/images/studio/menu.svg" alt="" width={17} height={17} />
      </button>
      {isComlogView && (
        <button
          type="button"
          aria-label={t`회차 목록 열기`}
          onClick={() => setOpenPanel('comlog')}
          className={`size-9 text-ink-muted ${ICON_BUTTON_CLASS}`}
        >
          <ScrollText aria-hidden size={17} strokeWidth={2.25} />
        </button>
      )}
      <button
        type="button"
        aria-label={t`커밋 내역 열기`}
        onClick={() => setOpenPanel('commits')}
        className={`size-9 ${ICON_BUTTON_CLASS}`}
      >
        <Image
          src="/images/studio/git-commit-menu.svg"
          alt=""
          width={17}
          height={17}
        />
      </button>
    </div>
  );
};

export default StudioMobileNav;
