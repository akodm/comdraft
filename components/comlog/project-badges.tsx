import { Lock } from 'lucide-react';
import { Trans } from '@lingui/react/macro';
import type { ComlogProjectStatus } from '@/lib/db/schema';

const BADGE_CLASS =
  'inline-flex h-6 shrink-0 items-center gap-1 rounded-full px-2.5 text-[12px] leading-none font-medium whitespace-nowrap';

/** 프로젝트 진행 상태 (진행 중 / 완료) */
export const ProjectStatusBadge = ({
  status,
}: {
  status: ComlogProjectStatus;
}) =>
  status === 'completed' ? (
    <span className={`${BADGE_CLASS} bg-surface text-ink-muted`}>
      <Trans>완료</Trans>
    </span>
  ) : (
    <span className={`${BADGE_CLASS} bg-brand-soft text-brand`}>
      <Trans>진행 중</Trans>
    </span>
  );

/** 작성자에게만 보이는 비공개 표시 (프로젝트·회차 공통) */
export const PrivateBadge = () => (
  <span className={`${BADGE_CLASS} bg-surface text-ink-muted`}>
    <Lock aria-hidden="true" className="size-3" strokeWidth={2} />
    <Trans>비공개</Trans>
  </span>
);

/** 작성자에게만 보이는 일부 공개 표시 (주소를 아는 사람만 볼 수 있음) */
export const UnlistedBadge = () => (
  <span className={`${BADGE_CLASS} bg-surface text-ink-muted`}>
    <Trans>일부 공개</Trans>
  </span>
);
