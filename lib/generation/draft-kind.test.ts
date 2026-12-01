import { describe, expect, it, vi } from 'vitest';

// vitest 는 Lingui 매크로를 변환하지 않으므로 라벨 정의만 통과시킴 (종류 목록이 options 에 있음)
vi.mock('@lingui/core/macro', () => ({ msg: (id: unknown) => id }));

import {
  parseRequestedKind,
  resolveRequestKind,
} from '@/lib/generation/draft-kind';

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

describe('parseRequestedKind', () => {
  it('종류를 보내지 않은 예전 화면의 요청은 일반 글', () => {
    expect(parseRequestedKind(undefined)).toBe('post');
  });

  it('알려진 종류는 그대로', () => {
    expect(parseRequestedKind('post')).toBe('post');
    expect(parseRequestedKind('comlog')).toBe('comlog');
  });

  it('알 수 없는 값은 null', () => {
    expect(parseRequestedKind('note')).toBeNull();
    expect(parseRequestedKind(null)).toBeNull();
    expect(parseRequestedKind(1)).toBeNull();
  });
});
