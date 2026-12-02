import {
  GENERATION_HOURLY_LIMIT,
  MAX_ACTIVE_GENERATIONS,
} from '@/lib/generation/limits';

// 새 작업을 받을 수 있는지 (시간당 요청 수 → 동시에 진행 중인 작업 수 순서로 확인)
export type GenerationSlotStatus = 'ok' | 'rate_limited' | 'too_many_active';

export interface GenerationSlotCounts {
  // 지난 1시간 동안 만든 작업 수
  recentJobs: number;
  // 진행 중(queued·running) 작업 수
  activeJobs: number;
  // 이번에 한꺼번에 만들 작업 수 (커밋 트리거 post log 는 2, 기본 1)
  required?: number;
}

// 진행 중 작업이 한도 아래라 required 개를 더 시작할 수 있는지 (새 작업·되묻기 재개 공통)
export const hasActiveCapacity = (activeJobs: number, required = 1) =>
  activeJobs + required <= MAX_ACTIVE_GENERATIONS;

export const decideGenerationSlot = ({
  recentJobs,
  activeJobs,
  required = 1,
}: GenerationSlotCounts): GenerationSlotStatus => {
  if (recentJobs + required > GENERATION_HOURLY_LIMIT) {
    return 'rate_limited';
  }

  if (!hasActiveCapacity(activeJobs, required)) {
    return 'too_many_active';
  }

  return 'ok';
};
