import { Trans } from '@lingui/react/macro';
import {
  PrivateBadge,
  UnlistedBadge,
} from '@/components/comlog/project-badges';
import LocalizedLink from '@/components/shared/localized-link';
import { formatDateTime } from '@/lib/dashboard/format';
import type { ComlogEntryListItem } from '@/lib/comlog/entries';
import { getComlogEntryPath } from '@/lib/comlog/paths';
import type { Locale } from '@/lib/i18n/config';

interface EntryListProps {
  project: { id: string; slug: string };
  entries: ComlogEntryListItem[];
  locale: Locale;
}

/**
 * 프로젝트 페이지의 회차 목록 (최신순): 제목, 게시 시각, 발췌, 썸네일(본문 첫 이미지, 없으면 그리지 않음)
 * - 게시 시각은 날짜와 시각까지 (매일 검수 루틴이 지난 하루 회차를 찾는 기준)
 * - 비공개·일부 공개 회차는 작성자에게만 보이고 각각 "비공개"·"일부 공개" 표시
 */
const EntryList = ({ project, entries, locale }: EntryListProps) => {
  if (entries.length === 0) {
    return (
      <p className="py-12 text-center text-[14px] leading-[1.7] text-ink-muted">
        <Trans>아직 게시된 회차가 없습니다</Trans>
      </p>
    );
  }

  return (
    <ul className="flex flex-col divide-y divide-line">
      {entries.map((entry) => (
        <li key={entry.id}>
          <article className="group relative flex items-start gap-4 py-5 pc:gap-6 pc:py-6">
            <div className="flex min-w-0 flex-1 flex-col gap-1.5 pc:gap-2">
              <div className="flex flex-wrap items-center gap-2 text-[13px] text-ink-faint">
                <time dateTime={entry.publishedAt.toISOString()}>
                  {formatDateTime(entry.publishedAt, locale)}
                </time>
                {entry.isPrivate && <PrivateBadge />}
                {!entry.isPrivate && entry.isUnlisted && <UnlistedBadge />}
              </div>
              <h3 className="line-clamp-2 text-[16px] leading-[1.45] font-bold tracking-[-0.3px] wrap-anywhere text-ink pc:text-[19px]">
                {/* 줄 전체를 덮는 링크 */}
                <LocalizedLink
                  href={getComlogEntryPath(project, entry)}
                  className="transition-colors after:absolute after:inset-0 group-hover:text-brand"
                >
                  {entry.title}
                </LocalizedLink>
              </h3>
              {entry.excerpt && (
                // 링크 덮개(after) 위에 글자를 그리되, 누르면 덮개로 통과시켜 상세로 이동
                <p className="pointer-events-none relative line-clamp-2 text-[14px] leading-[1.65] wrap-anywhere text-ink-muted pc:text-[15px]">
                  {entry.excerpt}
                </p>
              )}
            </div>
            {entry.thumbnailUrl && (
              // 게시 때 정리한 공개 저장소의 WebP 주소를 그대로 씀 (본문 이미지와 같은 파일)
              <img
                src={entry.thumbnailUrl}
                alt=""
                loading="lazy"
                decoding="async"
                className="size-20 shrink-0 rounded bg-surface object-cover pc:h-24 pc:w-36"
              />
            )}
          </article>
        </li>
      ))}
    </ul>
  );
};

export default EntryList;
