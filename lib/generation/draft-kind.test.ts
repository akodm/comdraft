import { describe, expect, it } from 'vitest';
import { resolveRequestKind } from '@/lib/generation/draft-kind';

describe('resolveRequestKind', () => {
  it('기존 초안이면 기존 종류가 이김', () => {
    expect(resolveRequestKind('post', 'comlog')).toBe('post');
    expect(resolveRequestKind('comlog', 'post')).toBe('comlog');
  });

  it('새 초안이면 요청한 종류', () => {
    expect(resolveRequestKind(null, 'comlog')).toBe('comlog');
    expect(resolveRequestKind(null, 'post')).toBe('post');
  });
});
