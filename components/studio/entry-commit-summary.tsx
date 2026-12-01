'use client';

import { Plural } from '@lingui/react/macro';
import { GitCommitHorizontal } from 'lucide-react';
import { useStudio } from '@/components/studio/studio-context';
import { useLocale } from '@/hooks/use-locale';
import { formatDate } from '@/lib/dashboard/format';
import { summarizeAppliedCommits } from '@/lib/studio/commit-selection';

/**
 * 회차 위 "커밋 N개 · 날짜 범위" 요약 (회차에 반영한 커밋 기준)
 * - 커밋 날짜는 저장하지 않으므로 커밋 내역에 불러온 커밋의 날짜로 범위를 보이고, 모르면 개수만
 */
const EntryCommitSummary = ({ appliedShas }: { appliedShas: string[] }) => {
  const locale = useLocale();
  const { commitHistory } = useStudio();
  const { count, from, to } = summarizeAppliedCommits(
    appliedShas,
    commitHistory.commits,
  );

  if (count === 0) {
    return null;
  }

  const fromDate = from ? formatDate(new Date(from), locale) : null;
  const toDate = to ? formatDate(new Date(to), locale) : null;
  const range =
    fromDate && toDate && fromDate !== toDate
      ? `${fromDate} – ${toDate}`
      : fromDate;

  return (
    <p className="flex shrink-0 items-center gap-1.5 text-[12px] leading-[normal] text-ink-faint">
      <GitCommitHorizontal aria-hidden size={14} strokeWidth={2.25} />
      <Plural value={count} other="커밋 #개" />
      {range && <span className="font-mono">· {range}</span>}
    </p>
  );
};

export default EntryCommitSummary;
