import { describe, expect, it } from 'vitest';
import { shouldOverwriteExcludedReason } from '@/lib/auto-draft/exclusion';

describe('shouldOverwriteExcludedReason', () => {
  it('밀린 커밋을 사용자가 제외하면 user 로 바꿈', () => {
    expect(shouldOverwriteExcludedReason('backlog', 'user')).toBe(true);
  });

  it('force_push 와 기존 user 사유는 덮어쓰지 않음', () => {
    expect(shouldOverwriteExcludedReason('force_push', 'user')).toBe(false);
    expect(shouldOverwriteExcludedReason('user', 'user')).toBe(false);
  });

  it('밀림 기록이 다른 사유를 덮어쓰지 않음', () => {
    expect(shouldOverwriteExcludedReason('user', 'backlog')).toBe(false);
    expect(shouldOverwriteExcludedReason('backlog', 'backlog')).toBe(false);
  });
});
