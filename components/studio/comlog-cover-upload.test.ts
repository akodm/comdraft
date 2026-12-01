import { describe, expect, it, vi } from 'vitest';
import {
  uploadComlogCoverFile,
  type CoverUploadDeps,
} from '@/components/studio/comlog-cover-upload';

vi.mock('@/lib/observability/report-error', () => ({ reportError: vi.fn() }));

const file = (name = 'cover.png', type = 'image/png', size = 1000) =>
  ({ name, type, size }) as File;

const deps = (overrides: Partial<CoverUploadDeps> = {}): CoverUploadDeps => ({
  request: vi.fn(async () => ({
    status: 'ok' as const,
    uploadId: 'upload-1',
    path: 'u/upload-1',
    token: 'token',
  })),
  upload: vi.fn(async () => true),
  finalize: vi.fn(async () => ({
    status: 'ok' as const,
    imageId: 'upload-1',
    url: 'https://x.supabase.co/cover.webp',
  })),
  ...overrides,
});

describe('uploadComlogCoverFile', () => {
  it('주소 발급 → 원본 올리기 → 변환 순서로 올리고 공개 주소를 돌려줌', async () => {
    const d = deps();

    await expect(uploadComlogCoverFile(d, 'repo-1', file())).resolves.toEqual({
      status: 'ok',
      url: 'https://x.supabase.co/cover.webp',
    });
    expect(d.upload).toHaveBeenCalledWith('u/upload-1', 'token', file());
    expect(d.finalize).toHaveBeenCalledWith('repo-1', 'upload-1');
  });

  it('형식·크기가 맞지 않으면 요청 없이 unsupported', async () => {
    const d = deps();

    await expect(
      uploadComlogCoverFile(d, 'repo-1', file('a.heic', 'image/heic')),
    ).resolves.toEqual({ status: 'unsupported', reason: 'heic' });
    await expect(
      uploadComlogCoverFile(d, 'repo-1', file('a.gif', 'text/plain')),
    ).resolves.toEqual({ status: 'unsupported', reason: 'type' });
    await expect(
      uploadComlogCoverFile(d, 'repo-1', file('a.png', 'image/png', 1e9)),
    ).resolves.toEqual({ status: 'unsupported', reason: 'too_large' });
    expect(d.request).not.toHaveBeenCalled();
  });

  it('주소 발급이 막히면 그 사유', async () => {
    const d = deps({
      request: vi.fn(async () => ({ status: 'rate_limited' as const })),
    });

    await expect(uploadComlogCoverFile(d, 'repo-1', file())).resolves.toEqual({
      status: 'rate_limited',
    });
    expect(d.upload).not.toHaveBeenCalled();
  });

  it('원본을 올리지 못하면 failed', async () => {
    const d = deps({ upload: vi.fn(async () => false) });

    await expect(uploadComlogCoverFile(d, 'repo-1', file())).resolves.toEqual({
      status: 'failed',
    });
    expect(d.finalize).not.toHaveBeenCalled();
  });

  it('서버가 거부한 형식은 unsupported, 던지면 failed', async () => {
    await expect(
      uploadComlogCoverFile(
        deps({
          finalize: vi.fn(async () => ({
            status: 'unsupported' as const,
            reason: 'type' as const,
          })),
        }),
        'repo-1',
        file(),
      ),
    ).resolves.toEqual({ status: 'unsupported', reason: 'type' });

    await expect(
      uploadComlogCoverFile(
        deps({
          request: vi.fn(async () => {
            throw new Error('network');
          }),
        }),
        'repo-1',
        file(),
      ),
    ).resolves.toEqual({ status: 'failed' });
  });
});
