'use client';

import LocalizedLink from '@/components/shared/localized-link';
import { useLocalizedPathname } from '@/hooks/use-localized-pathname';
import { COMLOG_PATH } from '@/lib/comlog/paths';

/**
 * 헤더의 comlog 메뉴 (목록·프로젝트·회차에서는 진한 글자색으로 현재 위치 표시)
 * - 메뉴 이름은 서비스 이름이라 언어와 무관하게 "comlog"
 */
const ComlogNavLink = () => {
  const path = useLocalizedPathname();
  const isCurrent = path === COMLOG_PATH || path.startsWith(`${COMLOG_PATH}/`);

  return (
    <LocalizedLink
      href={COMLOG_PATH}
      aria-current={isCurrent ? 'page' : undefined}
      className={`text-[15px] leading-[1.2] font-medium whitespace-nowrap ${
        isCurrent ? 'text-ink' : 'text-ink-muted hover:text-ink'
      }`}
    >
      comlog
    </LocalizedLink>
  );
};

export default ComlogNavLink;
