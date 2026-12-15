import { describe, expect, it, vi } from 'vitest';
import {
  getPublishRejection,
  translateAfterPublish,
} from '@/lib/translation/after-publish';

const input = {
  userId: 'u1',
  postId: 'p1',
  kind: 'post' as const,
  translate: true,
};

describe('translateAfterPublish', () => {
  it('번역을 고르지 않았거나 회차면 요청하지 않음', async () => {
    const request = vi.fn();

    expect(
      await translateAfterPublish(
        request,
        { ...input, translate: false },
        vi.fn(),
      ),
    ).toBeNull();
    expect(
      await translateAfterPublish(
        request,
        { ...input, kind: 'comlog' },
        vi.fn(),
      ),
    ).toBeNull();
    expect(request).not.toHaveBeenCalled();
  });

  it('요청 결과를 그대로 돌려줌', async () => {
    expect(
      await translateAfterPublish(
        async () => ({ status: 'requested' }),
        input,
        vi.fn(),
      ),
    ).toBe('requested');
    expect(
      await translateAfterPublish(
        async () => ({ status: 'rejected', code: 'daily_limit' }),
        input,
        vi.fn(),
      ),
    ).toBe('daily_limit');
  });

  it('요청이 던지면 보고하고 runner_unavailable (게시 결과는 호출한 쪽이 그대로 둠)', async () => {
    const onError = vi.fn();
    const error = new Error('down');

    expect(
      await translateAfterPublish(
        async () => {
          throw error;
        },
        input,
        onError,
      ),
    ).toBe('runner_unavailable');
    expect(onError).toHaveBeenCalledWith(error);
  });
});

describe('getPublishRejection', () => {
  it('번역 요청이 거절됐을 때만 사유를 돌려줌 (편집기에 머물러 사유를 보임)', () => {
    expect(getPublishRejection('daily_limit')).toBe('daily_limit');
    expect(getPublishRejection('runner_unavailable')).toBe(
      'runner_unavailable',
    );
  });

  it('요청했거나 번역을 고르지 않았으면 null (게시된 글로 이동)', () => {
    expect(getPublishRejection('requested')).toBeNull();
    expect(getPublishRejection(null)).toBeNull();
  });
});
