import { describe, expect, it } from 'vitest';
import { parseComlogBanInput } from '@/lib/admin/comlog-ban';

describe('parseComlogBanInput', () => {
  it('ban 은 앞뒤 공백을 뗀 사유가 필요함', () => {
    expect(parseComlogBanInput('ban', '  광고  ')).toEqual({
      action: 'ban',
      reason: '광고',
    });
  });

  it('ban 은 사유가 없거나 공백뿐이면 거절', () => {
    expect(parseComlogBanInput('ban', null)).toBeNull();
    expect(parseComlogBanInput('ban', '   ')).toBeNull();
  });

  it('ban 사유는 500자까지만', () => {
    expect(parseComlogBanInput('ban', 'a'.repeat(500))).not.toBeNull();
    expect(parseComlogBanInput('ban', 'a'.repeat(501))).toBeNull();
  });

  it('unban 은 사유를 무시', () => {
    expect(parseComlogBanInput('unban', '무시')).toEqual({
      action: 'unban',
      reason: null,
    });
    expect(parseComlogBanInput('unban', null)).toEqual({
      action: 'unban',
      reason: null,
    });
  });
});
