import { PgDialect } from 'drizzle-orm/pg-core';
import { describe, expect, it } from 'vitest';
import { adminKindCondition, regularPostCondition } from '@/lib/posts/kind';

const dialect = new PgDialect();

describe('regularPostCondition', () => {
  it("post.kind = 'post' 조건을 만든다", () => {
    const { sql, params } = dialect.sqlToQuery(regularPostCondition());

    expect(sql).toContain('"kind"');
    expect(params).toEqual(['post']);
  });
});

describe('adminKindCondition', () => {
  it('all 이면 거르지 않는다', () => {
    expect(adminKindCondition('all')).toBeUndefined();
  });

  it('post / comlog 는 그 종류만 거른다', () => {
    expect(dialect.sqlToQuery(adminKindCondition('comlog')!).params).toEqual([
      'comlog',
    ]);
    expect(dialect.sqlToQuery(adminKindCondition('post')!).params).toEqual([
      'post',
    ]);
  });
});
