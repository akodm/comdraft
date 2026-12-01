import type { DraftKind } from '@/lib/studio/options';

/**
 * 요청에 적용할 초안 종류
 * - 이미 있는 초안은 만들 때 정해진 종류가 이김 (클라이언트가 다른 종류를 보내도 바꿀 수 없음)
 * - 새 초안(기존 종류 null)은 요청한 종류
 */
export const resolveRequestKind = (
  existingDraftKind: DraftKind | null,
  requestedKind: DraftKind,
): DraftKind => existingDraftKind ?? requestedKind;
