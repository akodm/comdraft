import { PgDialect } from 'drizzle-orm/pg-core';
import { describe, expect, it, vi } from 'vitest';

vi.mock('@lingui/core/macro', () => ({ msg: (id: unknown) => id }));
vi.mock('server-only', () => ({}));
vi.mock('@/lib/db', () => ({ db: {} }));
vi.mock('@/lib/auto-draft/github', () => ({}));

import { consumedScopeCondition } from '@/lib/auto-draft/store';

// 조건을 값이 채워진 SQL 문자열로
const render = (scope: Parameters<typeof consumedScopeCondition>[0]) => {
  const { sql, params } = new PgDialect().sqlToQuery(
    consumedScopeCondition(scope),
  );
  return sql.replace(
    /\$(\d+)/g,
    (_, index) => `'${params[Number(index) - 1]}'`,
  );
};

describe('consumedScopeCondition', () => {
  it('post_trigger: 자동 초안 출처의 일반 글 작업만', () => {
    const sql = render('post_trigger');
    expect(sql).toContain(`"source" = 'commit_trigger'`);
    expect(sql).toContain(`"draft_kind" = 'post'`);
    expect(sql).not.toContain(`'comlog'`);
  });

  it('comlog: 출처와 상관없이 회차 작업', () => {
    const sql = render('comlog');
    expect(sql).toContain(`"draft_kind" = 'comlog'`);
    expect(sql).not.toContain('"source"');
  });

  it('both: 두 조건의 합', () => {
    const sql = render('both');
    expect(sql).toContain(' or ');
    expect(sql).toContain(`"draft_kind" = 'post'`);
    expect(sql).toContain(`"draft_kind" = 'comlog'`);
  });
});
