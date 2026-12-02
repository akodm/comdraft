import { PgDialect } from 'drizzle-orm/pg-core';
import { describe, expect, it } from 'vitest';
import { overwriteWhere, uniqueShas } from '@/lib/auto-draft/exclusion';

describe('overwriteWhere', () => {
  it('사용자 제외는 기존 backlog 행만 덮어쓰는 조건', () => {
    const { sql, params } = new PgDialect().sqlToQuery(overwriteWhere('user')!);

    expect(sql).toContain('"reason" = $1');
    expect(params).toEqual(['backlog']);
  });

  it('그 밖의 사유는 덮어쓰지 않음 (force_push 보존, 밀림 기록은 기존 사유 유지)', () => {
    expect(overwriteWhere('force_push')).toBeNull();
    expect(overwriteWhere('backlog')).toBeNull();
  });
});

describe('uniqueShas', () => {
  it('겹치는 SHA 를 순서대로 하나만 남김', () => {
    expect(uniqueShas(['a', 'b', 'a', 'c', 'b'])).toEqual(['a', 'b', 'c']);
  });

  it('빈 목록은 그대로', () => {
    expect(uniqueShas([])).toEqual([]);
  });
});
