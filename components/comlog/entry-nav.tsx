import { ArrowLeft, ChevronLeft, ChevronRight } from 'lucide-react';
import { Trans, useLingui } from '@lingui/react/macro';
import LocalizedLink from '@/components/shared/localized-link';
import { getComlogEntryPath, getComlogProjectPath } from '@/lib/comlog/paths';

interface EntryLink {
  id: string;
  slug: string;
  title: string;
}

interface EntryNavProps {
  project: { id: string; slug: string; name: string };
  // 보는 사람이 볼 수 있는 회차 사이의 이전(더 오래된)·다음(더 최근)
  previous: EntryLink | null;
  next: EntryLink | null;
}

const CELL_CLASS =
  'flex min-w-0 flex-col gap-1 rounded border border-line p-4 transition-colors hover:bg-surface';

/** 회차 상세 아래: 이전·다음 회차와 프로젝트로 돌아가기 */
const EntryNav = ({ project, previous, next }: EntryNavProps) => {
  const { t } = useLingui();
  const { name } = project;

  return (
    <nav aria-label={t`회차 이동`} className="flex flex-col gap-4">
      {(previous || next) && (
        <div className="grid grid-cols-1 gap-3 pc:grid-cols-2">
          {previous ? (
            <LocalizedLink
              href={getComlogEntryPath(project, previous)}
              rel="prev"
              className={CELL_CLASS}
            >
              <span className="flex items-center gap-1 text-[12px] text-ink-faint">
                <ChevronLeft aria-hidden="true" className="size-3.5" />
                <Trans>이전 회차</Trans>
              </span>
              <span className="truncate text-[14px] font-medium text-ink">
                {previous.title}
              </span>
            </LocalizedLink>
          ) : (
            <span aria-hidden="true" className="hidden pc:block" />
          )}
          {next && (
            <LocalizedLink
              href={getComlogEntryPath(project, next)}
              rel="next"
              className={`${CELL_CLASS} pc:items-end pc:text-right`}
            >
              <span className="flex items-center gap-1 text-[12px] text-ink-faint">
                <Trans>다음 회차</Trans>
                <ChevronRight aria-hidden="true" className="size-3.5" />
              </span>
              <span className="max-w-full truncate text-[14px] font-medium text-ink">
                {next.title}
              </span>
            </LocalizedLink>
          )}
        </div>
      )}
      <LocalizedLink
        href={getComlogProjectPath(project)}
        className="inline-flex items-center gap-1.5 self-start text-[14px] font-medium text-ink-muted hover:text-ink"
      >
        <ArrowLeft aria-hidden="true" className="size-4" />
        <Trans>{name} 프로젝트로 돌아가기</Trans>
      </LocalizedLink>
    </nav>
  );
};

export default EntryNav;
