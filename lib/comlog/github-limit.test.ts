import { describe, expect, it, vi } from 'vitest';

// server-only 는 서버 컴포넌트 밖에서 import 하면 던지므로 테스트에서는 비운다
vi.mock('server-only', () => ({}));

// insert … on conflict do update … returning 만 흉내 내는 가짜 DB (올린 뒤의 수를 돌려줌)
const captured: { values?: { key: string; count: number } } = {};
const state = { count: 0 };
const builder = {
  insert: () => builder,
  values: (values: { key: string; count: number }) => {
    captured.values = values;
    return builder;
  },
  onConflictDoUpdate: () => builder,
  returning: async () => [{ count: state.count }],
};
vi.mock('@/lib/db', () => ({ db: builder }));

const { consumeComlogGithubCheck, COMLOG_GITHUB_HOURLY_LIMIT } =
  await import('@/lib/comlog/github-limit');

describe('consumeComlogGithubCheck', () => {
  it('사용자별 키로 셈', async () => {
    state.count = 1;

    await consumeComlogGithubCheck('u1');

    expect(captured.values).toMatchObject({
      key: 'comlog-github:u1',
      count: 1,
    });
  });

  it('시간당 30회까지 허용하고 넘으면 거절 (설치 단위 GitHub 호출 한도를 한 사용자가 다 쓰지 않게)', async () => {
    expect(COMLOG_GITHUB_HOURLY_LIMIT).toBe(30);

    state.count = COMLOG_GITHUB_HOURLY_LIMIT;
    await expect(consumeComlogGithubCheck('u1')).resolves.toBe(true);

    state.count = COMLOG_GITHUB_HOURLY_LIMIT + 1;
    await expect(consumeComlogGithubCheck('u1')).resolves.toBe(false);
  });
});
