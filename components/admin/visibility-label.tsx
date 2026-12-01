import { Trans } from '@lingui/react/macro';

/** 공개 범위 문구 (public 외를 모두 일부 공개로 보이지 않게 private 는 비공개로 따로 표시) */
const VisibilityLabel = ({ visibility }: { visibility: string }) => {
  if (visibility === 'public') {
    return <Trans>전체 공개</Trans>;
  }

  return visibility === 'private' ? (
    <Trans>비공개</Trans>
  ) : (
    <Trans>일부 공개</Trans>
  );
};

export default VisibilityLabel;
