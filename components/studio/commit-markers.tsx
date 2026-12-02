'use client';

import Image from 'next/image';
import { useLingui } from '@lingui/react/macro';
import Tooltip from '@/components/shared/tooltip';
import { MAX_GENERATION_COMMITS } from '@/lib/generation/limits';
import type { CommitMarker } from '@/lib/auto-draft/markers';
import type { DraftKind } from '@/lib/studio/options';

const MARKER_ICONS: Record<CommitMarker['kind'], string> = {
  anchor: '/images/studio/flag.svg',
  auto: '/images/studio/layers.svg',
  excluded: '/images/studio/circle-slash.svg',
  consumed: '/images/studio/circle-check.svg',
  comlog_used: '/images/studio/circle-check.svg',
  not_collected: '/images/studio/git-merge.svg',
  backlog: '/images/studio/clock-alert.svg',
  applied: '/images/studio/check-check.svg',
};

interface CommitMarkersProps {
  markers: CommitMarker[];
  // 보고 있는 초안의 종류 ("적용됨" 문구를 회차/초안으로 나눔, 새 초안 화면이면 null)
  draftKind: DraftKind | null;
}

/**
 * 커밋 줄의 자동 초안 표시 아이콘 (기준점, 자동 대상, 제외됨, 이미 사용됨, 수집 안 됨, 밀림, 적용됨)
 * - 아이콘마다 같은 문구의 툴팁과 aria-label, 키보드로 포커스해 툴팁을 볼 수 있음
 */
const CommitMarkers = ({ markers, draftKind }: CommitMarkersProps) => {
  const { t } = useLingui();
  const max = MAX_GENERATION_COMMITS;

  const getLabel = (marker: CommitMarker) => {
    switch (marker.kind) {
      case 'anchor':
        return t`자동 초안은 이 커밋부터 위로 최대 ${max}개를 사용합니다`;
      case 'auto': {
        const position = marker.position;

        return t`[comdraft] 커밋을 올리면 이 커밋이 초안에 포함됩니다 (${position}/${max})`;
      }
      case 'excluded':
        return marker.reason === 'force_push'
          ? t`force push 로 올라와 제외된 커밋입니다`
          : t`제외한 커밋입니다. 자동 대상에 들어가지 않습니다`;
      case 'consumed':
        return t`이미 자동 초안에 사용한 커밋입니다`;
      case 'comlog_used':
        return t`회차에 사용됨`;
      case 'not_collected':
        return t`머지 커밋은 내용이 없어 자동 대상에 들어가지 않습니다`;
      case 'backlog':
        return t`밀린 커밋: 할당량 때문에 회차로 기록하지 못했습니다`;
      case 'applied':
        return draftKind === 'comlog'
          ? t`이 회차에 적용됨`
          : t`이 초안에 적용됨`;
    }
  };

  return markers.map((marker) => {
    const label = getLabel(marker);

    return (
      <Tooltip key={marker.kind} label={label}>
        <span
          // 키보드로 포커스해야 툴팁을 볼 수 있어 아이콘도 포커스를 받음
          // eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex
          tabIndex={0}
          role="img"
          aria-label={label}
          className="flex size-5 shrink-0 items-center justify-center rounded outline-none focus-visible:ring-2 focus-visible:ring-brand"
        >
          <Image
            src={MARKER_ICONS[marker.kind]}
            alt=""
            width={14}
            height={14}
          />
        </span>
      </Tooltip>
    );
  });
};

export default CommitMarkers;
