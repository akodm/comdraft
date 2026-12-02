import { DRAFT_KINDS, type DraftKind } from '@/lib/studio/options';

/**
 * 요청에 적용할 초안 종류
 * - 이미 있는 초안은 만들 때 정해진 종류가 이김 (클라이언트가 다른 종류를 보내도 바꿀 수 없음)
 * - 새 초안(기존 종류 null)은 요청한 종류
 */
export const resolveRequestKind = (
  existingDraftKind: DraftKind | null,
  requestedKind: DraftKind,
): DraftKind => existingDraftKind ?? requestedKind;

/**
 * 요청에 실린 초안 종류 확인 (서버 액션 인자는 신뢰하지 않음)
 * - 종류를 보내지 않으면 일반 글: 배포 중 예전 화면이 보낸 요청도 그대로 받음
 * - 알 수 없는 값은 null
 */
export const parseRequestedKind = (value: unknown): DraftKind | null =>
  value === undefined
    ? 'post'
    : (DRAFT_KINDS.find((kind) => kind === value) ?? null);
