import { describe, expect, it, vi } from 'vitest';

vi.mock('@lingui/core/macro', () => ({ msg: (id: unknown) => id }));
vi.mock('server-only', () => ({}));
vi.mock('@/lib/db', () => ({ db: {} }));
vi.mock('@/lib/auto-draft/github', () => ({}));
vi.mock('@/lib/auto-draft/store', () => ({}));
vi.mock('@/lib/generation/draft-job', () => ({}));
vi.mock('@/lib/generation/jobs', () => ({}));
vi.mock('@/lib/generation/get-runner', () => ({}));
vi.mock('@/lib/observability/report-error', () => ({ reportError: vi.fn() }));

import type { BranchCommit } from '@/lib/auto-draft/batch';
import {
  recordUnexpectedFailure,
  runAutoDraft,
  type RunDeps,
} from '@/lib/auto-draft/run';
import type { PushTarget } from '@/lib/auto-draft/store';
import type { TriggerOptions } from '@/lib/auto-draft/trigger';
import type { TriggerPush } from '@/lib/auto-draft/webhook';
import type { DraftJobRequest } from '@/lib/generation/draft-job';
import { reportError } from '@/lib/observability/report-error';
import { DEFAULT_PROMPT_OPTIONS } from '@/lib/studio/options';

// 경계 = 첫 커밋 c1 의 첫 부모
const OLD = 'c0';

const target = (
  over: Partial<PushTarget['setting']> = {},
  comlogEnabled = false,
): PushTarget => ({
  userId: 'u1',
  repositoryId: 'r1',
  githubAccountId: '1',
  comlogEnabled,
  user: { id: 'u1', role: 'basic', bannedAt: null },
  repo: { installationId: 1, owner: 'o', name: 'n', branch: 'main' },
  setting: {
    prompt: '프리셋',
    options: { ...DEFAULT_PROMPT_OPTIONS, model: 'haiku' },
    translate: false,
    boundarySha: OLD,
    ...over,
  },
});

const commit = (n: number, message = `커밋 ${n}`): BranchCommit => ({
  sha: `c${n}`,
  parentShas: [`c${n - 1}`],
  message,
});

// 트리거 하나인 푸시 (끝 SHA 기본값은 트리거 자신)
const push = (
  sha: string,
  options: Partial<TriggerOptions> = {},
  headSha: string = sha,
): TriggerPush => ({
  headSha,
  trigger: {
    sha,
    options: { targets: { post: false, log: false }, ...options },
  },
});

// 부모를 직접 지정하는 커밋
const node = (
  sha: string,
  parentShas: string[],
  message = sha,
): BranchCommit => ({ sha, parentShas, message });

const makeDeps = (over: Partial<RunDeps> = {}) => {
  const deps = {
    compare: vi.fn(async () => ({
      status: 'ok' as const,
      commits: [commit(1), commit(2), commit(3, '[comdraft]')],
    })),
    findEmptyCommits: vi.fn(async () => new Set<string>()),
    findConsumedShas: vi.fn(async () => new Set<string>()),
    listExcludedShas: vi.fn(async () => new Map()),
    gate: vi.fn(async () => ({ status: 'ok' as const, githubToken: 'tok' })),
    // 요청마다 초안·작업 하나 (d1/j1, d2/j2 …)
    createDraftJobs: vi.fn(
      async (_u: string, _r: string, requests: DraftJobRequest[]) => ({
        status: 'created' as const,
        jobs: requests.map((_, i) => ({
          draftId: `d${i + 1}`,
          jobId: `j${i + 1}`,
        })),
      }),
    ),
    startRunner: vi.fn(async () => {}),
    failJob: vi.fn(async () => null),
    recordFailure: vi.fn(async () => 'recorded' as const),
    moveBoundary: vi.fn(async () => true),
    recordBacklog: vi.fn(async () => {}),
    clearBoundaryClaim: vi.fn(async () => {}),
    getBoundary: vi.fn(async (): Promise<string | null> => OLD),
    getLocale: vi.fn(async () => 'en' as const),
    ...over,
  };
  return deps as typeof deps & RunDeps;
};

describe('runAutoDraft', () => {
  it('프리셋이 비면 no_preset', async () => {
    const deps = makeDeps();
    const out = await runAutoDraft(target({ prompt: '  ' }), push('c3'), deps);
    expect(out).toEqual({ status: 'skipped', errorCode: 'no_preset' });
    expect(deps.recordFailure).toHaveBeenCalledWith(
      expect.objectContaining({ errorCode: 'no_preset', triggerSha: 'c3' }),
    );
    expect(deps.gate).not.toHaveBeenCalled();
  });

  it('경계가 null 이면 anchor_missing', async () => {
    const deps = makeDeps();
    const out = await runAutoDraft(
      target({ boundarySha: null }),
      push('c3'),
      deps,
    );
    expect(out).toEqual({ status: 'skipped', errorCode: 'anchor_missing' });
    expect(deps.compare).not.toHaveBeenCalled();
  });

  it('gate quota 소진은 quota_exceeded 로 매핑, 헤더는 null', async () => {
    const deps = makeDeps({
      gate: vi.fn(async () => ({
        status: 'quota_exhausted' as const,
        resetsAt: 'x',
      })),
    });
    const out = await runAutoDraft(target(), push('c3'), deps);
    expect(out).toEqual({ status: 'skipped', errorCode: 'quota_exceeded' });
    expect(deps.gate).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'u1' }),
      null,
    );
  });

  it('gate 의 다른 상태는 같은 이름의 코드', async () => {
    const deps = makeDeps({
      gate: vi.fn(async () => ({ status: 'github_reauth' as const })),
    });
    const out = await runAutoDraft(target(), push('c3'), deps);
    expect(out).toEqual({ status: 'skipped', errorCode: 'github_reauth' });
  });

  it('허용되지 않는 모델이면 model_locked', async () => {
    const deps = makeDeps();
    const t = target({
      options: { ...DEFAULT_PROMPT_OPTIONS, model: 'opus' },
    });
    const out = await runAutoDraft(t, push('c3'), deps);
    expect(out).toEqual({ status: 'skipped', errorCode: 'model_locked' });
  });

  it('compare 가 anchor_missing(diverged·404) 이면 anchor_missing, 경계는 그대로', async () => {
    const deps = makeDeps({
      compare: vi.fn(async () => ({ status: 'anchor_missing' as const })),
    });
    const out = await runAutoDraft(target(), push('c3'), deps);
    expect(out).toEqual({ status: 'skipped', errorCode: 'anchor_missing' });
    expect(deps.moveBoundary).not.toHaveBeenCalled();
  });

  it('compare 에 커밋이 없으면(identical·behind) no_commits, 트리거 SHA 로 기록', async () => {
    const deps = makeDeps({
      compare: vi.fn(async () => ({ status: 'ok' as const, commits: [] })),
    });
    const out = await runAutoDraft(target(), push('c3'), deps);
    expect(out).toEqual({ status: 'skipped', errorCode: 'no_commits' });
    expect(deps.recordFailure).toHaveBeenCalledWith(
      expect.objectContaining({ errorCode: 'no_commits', triggerSha: 'c3' }),
    );
    expect(deps.moveBoundary).not.toHaveBeenCalled();
    expect(deps.createDraftJobs).not.toHaveBeenCalled();
  });

  it('묶음이 비면 no_commits, 경계는 건드리지 않음', async () => {
    const deps = makeDeps({
      compare: vi.fn(async () => ({
        status: 'ok' as const,
        commits: [commit(1, '[comdraft]')],
      })),
      findEmptyCommits: vi.fn(async () => new Set(['c1'])),
    });
    const out = await runAutoDraft(target(), push('c1'), deps);
    expect(out).toEqual({ status: 'skipped', errorCode: 'no_commits' });
    expect(deps.moveBoundary).not.toHaveBeenCalled();
  });

  it('정상: compare(경계, 푸시 끝), 최신순 commitShas, 끝까지 봤으면 경계 → 푸시 끝, 러너 시작', async () => {
    // 같은 푸시에서 트리거(c3) 뒤에 c4·c5 가 와도 모두 이번 묶음
    const deps = makeDeps({
      compare: vi.fn(async () => ({
        status: 'ok' as const,
        commits: [
          commit(1),
          commit(2),
          commit(3, '[comdraft] friendly'),
          commit(4),
          commit(5),
        ],
      })),
    });
    const out = await runAutoDraft(
      target(),
      push('c3', { tone: 'friendly' }, 'c5'),
      deps,
    );
    expect(out).toEqual({ status: 'started', jobIds: ['j1'] });
    expect(deps.compare).toHaveBeenCalledWith(expect.anything(), OLD, 'c5');
    expect(deps.moveBoundary).toHaveBeenCalledTimes(1);
    expect(deps.moveBoundary).toHaveBeenCalledWith('u1', 'r1', OLD, 'c5');
    expect(deps.createDraftJobs).toHaveBeenCalledWith(
      'u1',
      'r1',
      [
        expect.objectContaining({
          prompt: '프리셋',
          commitShas: ['c5', 'c4', 'c3', 'c2', 'c1'],
          codeInputs: [],
          referenceUrls: [],
          draftId: null,
          source: 'commit_trigger',
          triggerSha: 'c3',
          options: expect.objectContaining({ tone: 'friendly' }),
        }),
      ],
      'en',
    );
    expect(deps.startRunner).toHaveBeenCalledWith({
      jobId: 'j1',
      githubToken: 'tok',
    });
    expect(deps.recordFailure).not.toHaveBeenCalled();
  });

  it('게시할 때 번역: translate 단어나 저장소 설정이면 일반 글 초안에 표시, 회차에는 표시하지 않음', async () => {
    const cases = [
      { setting: false, options: {}, expected: false },
      { setting: false, options: { translate: true as const }, expected: true },
      { setting: true, options: {}, expected: true },
    ];

    for (const { setting, options, expected } of cases) {
      const deps = makeDeps();

      await runAutoDraft(
        target({ translate: setting }),
        push('c3', options),
        deps,
      );
      expect(deps.createDraftJobs).toHaveBeenCalledWith(
        'u1',
        'r1',
        [
          expect.objectContaining({
            draftKind: 'post',
            translateOnPublish: expected,
          }),
        ],
        'en',
      );
    }

    const deps = makeDeps();
    await runAutoDraft(
      target({ translate: true }, true),
      push('c3', { translate: true, targets: { post: true, log: true } }),
      deps,
    );
    expect(deps.createDraftJobs).toHaveBeenCalledWith(
      'u1',
      'r1',
      [
        expect.objectContaining({
          draftKind: 'post',
          translateOnPublish: true,
        }),
        expect.objectContaining({
          draftKind: 'comlog',
          translateOnPublish: false,
        }),
      ],
      'en',
    );
  });

  it('빈 트리거 확인은 트리거 커밋에만, 빈 트리거는 묶음에서 빠지고 경계는 푸시 끝', async () => {
    const deps = makeDeps({
      findEmptyCommits: vi.fn(async () => new Set(['c3'])),
    });
    const out = await runAutoDraft(target(), push('c3'), deps);
    expect(deps.findEmptyCommits).toHaveBeenCalledWith(expect.anything(), [
      'c3',
    ]);
    expect(out).toMatchObject({ status: 'started' });
    expect(deps.createDraftJobs).toHaveBeenCalledWith(
      'u1',
      'r1',
      [expect.objectContaining({ commitShas: ['c2', 'c1'] })],
      'en',
    );
    expect(deps.moveBoundary).toHaveBeenCalledWith('u1', 'r1', OLD, 'c3');
  });

  it('PR 머지 커밋 흐름: PR 안의 [comdraft] 로 실행, PR 커밋도 묶음, 머지 커밋은 빠짐', async () => {
    // main: c0 → c1, PR: f1 → f2([comdraft] long) 를 m(c1, f2) 로 머지
    const deps = makeDeps({
      compare: vi.fn(async () => ({
        status: 'ok' as const,
        commits: [
          node('f1', [OLD]),
          commit(1),
          node('f2', ['f1'], '[comdraft] long'),
          node('m', ['c1', 'f2']),
        ],
      })),
    });
    const out = await runAutoDraft(
      target(),
      push('f2', { length: 'long' }, 'm'),
      deps,
    );
    expect(out).toEqual({ status: 'started', jobIds: ['j1'] });
    expect(deps.compare).toHaveBeenCalledWith(expect.anything(), OLD, 'm');
    expect(deps.createDraftJobs).toHaveBeenCalledWith(
      'u1',
      'r1',
      [
        expect.objectContaining({
          commitShas: ['f2', 'c1', 'f1'],
          triggerSha: 'f2',
          options: expect.objectContaining({ length: 'long' }),
        }),
      ],
      'en',
    );
    expect(deps.moveBoundary).toHaveBeenCalledWith('u1', 'r1', OLD, 'm');
  });

  it('squash 머지 흐름: GitHub 가 만든 squash 커밋이 대상이자 트리거', async () => {
    const deps = makeDeps({
      compare: vi.fn(async () => ({
        status: 'ok' as const,
        commits: [commit(1), commit(2, '[comdraft] lecture PR 제목 (#3)')],
      })),
    });
    const out = await runAutoDraft(
      target(),
      push('c2', { postType: 'lecture' }),
      deps,
    );
    expect(out).toEqual({ status: 'started', jobIds: ['j1'] });
    expect(deps.createDraftJobs).toHaveBeenCalledWith(
      'u1',
      'r1',
      [
        expect.objectContaining({
          commitShas: ['c2', 'c1'],
          triggerSha: 'c2',
          options: expect.objectContaining({ postType: 'lecture' }),
        }),
      ],
      'en',
    );
    expect(deps.moveBoundary).toHaveBeenCalledWith('u1', 'r1', OLD, 'c2');
  });

  it('이미 자동 초안에 쓴 커밋은 이 사용자·저장소로 조회해 묶음에서 뺌', async () => {
    const deps = makeDeps({
      findConsumedShas: vi.fn(async () => new Set(['c1'])),
    });
    await runAutoDraft(target(), push('c3'), deps);
    expect(deps.findConsumedShas).toHaveBeenCalledWith(
      'u1',
      'r1',
      ['c1', 'c2', 'c3'],
      'post_trigger',
    );
    expect(deps.createDraftJobs).toHaveBeenCalledWith(
      'u1',
      'r1',
      [expect.objectContaining({ commitShas: ['c3', 'c2'] })],
      'en',
    );
  });

  // 25개 커밋, c25 가 트리거
  const capped = () => {
    const commits = Array.from({ length: 25 }, (_, i) =>
      commit(i + 1, i === 24 ? '[comdraft]' : undefined),
    );
    return vi.fn(async () => ({ status: 'ok' as const, commits }));
  };

  it('20개에서 잘리면 경계를 옮기지 않고 작업을 만듦', async () => {
    const deps = makeDeps({ compare: capped() });
    const out = await runAutoDraft(target(), push('c25'), deps);
    expect(out).toEqual({ status: 'started', jobIds: ['j1'] });
    expect(deps.moveBoundary).not.toHaveBeenCalled();
    expect(deps.createDraftJobs).toHaveBeenCalledWith(
      'u1',
      'r1',
      [
        expect.objectContaining({
          commitShas: Array.from({ length: 20 }, (_, i) => `c${20 - i}`),
          triggerSha: 'c25',
        }),
      ],
      'en',
    );
  });

  it('20개에서 잘린 뒤 작업을 못 만들면 실패 기록만, 경계는 건드리지 않음', async () => {
    const deps = makeDeps({
      compare: capped(),
      createDraftJobs: vi.fn(async () => ({ status: 'rate_limited' as const })),
    });
    const out = await runAutoDraft(target(), push('c25'), deps);
    expect(out).toEqual({ status: 'skipped', errorCode: 'rate_limited' });
    expect(deps.moveBoundary).not.toHaveBeenCalled();
  });

  it('20개에서 잘린 뒤 실행기를 시작하지 못하면 작업 실패 처리, 경계는 건드리지 않음', async () => {
    const deps = makeDeps({
      compare: capped(),
      startRunner: vi.fn(async () => {
        throw new Error('down');
      }),
    });
    const out = await runAutoDraft(target(), push('c25'), deps);
    expect(out).toEqual({ status: 'skipped', errorCode: 'runner_unavailable' });
    expect(deps.failJob).toHaveBeenCalledWith('j1', 'runner_unavailable');
    expect(deps.moveBoundary).not.toHaveBeenCalled();
  });

  it('20개에서 잘린 뒤 createDraftJobs 가 던지면 원래 오류, 경계는 건드리지 않음', async () => {
    const deps = makeDeps({
      compare: capped(),
      createDraftJobs: vi.fn(async () => {
        throw new Error('orig');
      }),
    });
    await expect(runAutoDraft(target(), push('c25'), deps)).rejects.toThrow(
      'orig',
    );
    expect(deps.moveBoundary).not.toHaveBeenCalled();
  });

  it('선점 CAS 가 계속 실패하면 3번 다시 계산한 뒤 no_commits, 작업을 만들지 않음', async () => {
    const deps = makeDeps({ moveBoundary: vi.fn(async () => false) });
    const out = await runAutoDraft(target(), push('c3'), deps);
    expect(out).toEqual({ status: 'skipped', errorCode: 'no_commits' });
    expect(deps.compare).toHaveBeenCalledTimes(3);
    expect(deps.getBoundary).toHaveBeenCalledTimes(2);
    expect(deps.createDraftJobs).not.toHaveBeenCalled();
  });

  it('다른 트리거가 먼저 경계를 옮겼으면 새 경계로 다시 계산해 남은 커밋으로 실행', async () => {
    const compare = vi.fn(async (_repo: unknown, base: string) => ({
      status: 'ok' as const,
      // 새 경계(c2) 이후에는 c3 만 남음
      commits: base === 'c2' ? [commit(3)] : [commit(1), commit(2), commit(3)],
    }));
    const deps = makeDeps({
      compare: compare as unknown as RunDeps['compare'],
      moveBoundary: vi
        .fn<RunDeps['moveBoundary']>()
        .mockResolvedValueOnce(false)
        .mockResolvedValue(true),
      getBoundary: vi.fn(async () => 'c2'),
    });
    const out = await runAutoDraft(target(), push('c3'), deps);
    expect(out).toEqual({ status: 'started', jobIds: ['j1'] });
    expect(compare).toHaveBeenLastCalledWith(expect.anything(), 'c2', 'c3');
    expect(deps.moveBoundary).toHaveBeenLastCalledWith('u1', 'r1', 'c2', 'c3');
    expect(deps.createDraftJobs).toHaveBeenCalledWith(
      'u1',
      'r1',
      [expect.objectContaining({ commitShas: ['c3'] })],
      'en',
    );
  });

  it('다시 읽은 경계가 없으면 anchor_missing', async () => {
    const deps = makeDeps({
      moveBoundary: vi.fn(async () => false),
      getBoundary: vi.fn(async () => null),
    });
    const out = await runAutoDraft(target(), push('c3'), deps);
    expect(out).toEqual({ status: 'skipped', errorCode: 'anchor_missing' });
    expect(deps.createDraftJobs).not.toHaveBeenCalled();
  });

  it('20개에서 잘린 묶음이 다른 트리거와 겹치면(overlap) 사용된 커밋을 빼고 다음 묶음으로 실행', async () => {
    const commits = Array.from({ length: 25 }, (_, i) => commit(i + 1));
    const used = new Set(commits.slice(0, 20).map((c) => c.sha));
    const findConsumedShas = vi
      .fn<RunDeps['findConsumedShas']>()
      .mockResolvedValueOnce(new Set())
      .mockResolvedValue(used);
    const deps = makeDeps({
      compare: vi.fn(async () => ({ status: 'ok' as const, commits })),
      findConsumedShas,
      createDraftJobs: vi
        .fn<RunDeps['createDraftJobs']>()
        .mockResolvedValueOnce({ status: 'overlap' })
        .mockResolvedValue({
          status: 'created',
          jobs: [{ draftId: 'd1', jobId: 'j1' }],
        }),
    });
    const out = await runAutoDraft(target(), push('c25'), deps);
    expect(out).toEqual({ status: 'started', jobIds: ['j1'] });
    expect(deps.createDraftJobs).toHaveBeenLastCalledWith(
      'u1',
      'r1',
      [
        expect.objectContaining({
          commitShas: ['c25', 'c24', 'c23', 'c22', 'c21'],
        }),
      ],
      'en',
    );
    // 두 번째 묶음은 끝까지 봐서 경계를 푸시 끝으로 선점
    expect(deps.moveBoundary).toHaveBeenCalledWith('u1', 'r1', OLD, 'c25');
  });

  it('끝까지 본 묶음이 overlap 이면 선점한 경계를 되돌린 뒤 다시 계산', async () => {
    const deps = makeDeps({
      createDraftJobs: vi
        .fn<RunDeps['createDraftJobs']>()
        .mockResolvedValue({ status: 'overlap' }),
    });
    const out = await runAutoDraft(target(), push('c3'), deps);
    expect(out).toEqual({ status: 'skipped', errorCode: 'no_commits' });
    expect(deps.createDraftJobs).toHaveBeenCalledTimes(3);
    expect(deps.moveBoundary).toHaveBeenLastCalledWith('u1', 'r1', 'c3', OLD);
    expect(deps.startRunner).not.toHaveBeenCalled();
  });

  it('slot rate_limited 면 실패 기록 + 경계 되돌림', async () => {
    const deps = makeDeps({
      createDraftJobs: vi.fn(async () => ({ status: 'rate_limited' as const })),
    });
    const out = await runAutoDraft(target(), push('c3', {}, 'c3'), deps);
    expect(out).toEqual({ status: 'skipped', errorCode: 'rate_limited' });
    expect(deps.moveBoundary).toHaveBeenLastCalledWith('u1', 'r1', 'c3', OLD);
    expect(deps.recordFailure).toHaveBeenCalledWith(
      expect.objectContaining({ errorCode: 'rate_limited' }),
    );
  });

  it('busy 는 too_many_active', async () => {
    const deps = makeDeps({
      createDraftJobs: vi.fn(async () => ({ status: 'busy' as const })),
    });
    const out = await runAutoDraft(target(), push('c3'), deps);
    expect(out).toEqual({ status: 'skipped', errorCode: 'too_many_active' });
  });

  it('createDraftJobs duplicate 면 duplicate, 러너 안 부르고 경계 되돌림', async () => {
    const deps = makeDeps({
      createDraftJobs: vi.fn(async () => ({ status: 'duplicate' as const })),
    });
    const out = await runAutoDraft(target(), push('c3'), deps);
    expect(out).toEqual({ status: 'duplicate' });
    expect(deps.startRunner).not.toHaveBeenCalled();
    expect(deps.moveBoundary).toHaveBeenLastCalledWith('u1', 'r1', 'c3', OLD);
    expect(deps.recordFailure).not.toHaveBeenCalled();
  });

  it('runner 실패면 작업 실패 처리, 경계 되돌림, 실패 행은 따로 안 만듦', async () => {
    const deps = makeDeps({
      startRunner: vi.fn(async () => {
        throw new Error('down');
      }),
    });
    const out = await runAutoDraft(target(), push('c3'), deps);
    expect(out).toEqual({ status: 'skipped', errorCode: 'runner_unavailable' });
    expect(deps.failJob).toHaveBeenCalledWith('j1', 'runner_unavailable');
    expect(deps.moveBoundary).toHaveBeenLastCalledWith('u1', 'r1', 'c3', OLD);
    expect(deps.recordFailure).not.toHaveBeenCalled();
  });

  it('failJob 이 실패해도 경계는 먼저 되돌림', async () => {
    const deps = makeDeps({
      startRunner: vi.fn(async () => {
        throw new Error('down');
      }),
      failJob: vi.fn(async () => {
        throw new Error('db');
      }),
    });
    await expect(runAutoDraft(target(), push('c3'), deps)).rejects.toThrow(
      'db',
    );
    expect(deps.moveBoundary).toHaveBeenLastCalledWith('u1', 'r1', 'c3', OLD);
  });

  it('createDraftJobs 가 던지면 경계를 되돌리고 원래 오류를 던짐', async () => {
    const moveBoundary = vi
      .fn()
      .mockResolvedValueOnce(true)
      .mockRejectedValueOnce(new Error('revert'));
    const deps = makeDeps({
      moveBoundary,
      createDraftJobs: vi.fn(async () => {
        throw new Error('orig');
      }),
    });
    await expect(runAutoDraft(target(), push('c3'), deps)).rejects.toThrow(
      'orig',
    );
    expect(moveBoundary).toHaveBeenLastCalledWith('u1', 'r1', 'c3', OLD);
  });

  // 웹훅 재전송 시뮬레이션: 작업 행·실패 행이 같은 (user, trigger_sha, draft_kind) 유일 인덱스를 나눠 씀
  const redeliveryDeps = (commits: BranchCommit[]) => {
    let boundary = OLD;
    // `${trigger_sha}:${draft_kind}`
    const triggerKeys = new Set<string>();
    const consumed = new Set<string>();
    const deps = makeDeps({
      compare: vi.fn(async (_repo: unknown, base: string, head: string) => {
        const from = commits.findIndex((c) => c.sha === base);
        const to = commits.findIndex((c) => c.sha === head);
        // 경계가 이미 푸시 끝이면 identical → 커밋 없음
        return {
          status: 'ok' as const,
          commits: base === head ? [] : commits.slice(from + 1, to + 1),
        };
      }),
      findConsumedShas: vi.fn(
        async (_u: string, _r: string, shas: string[]) =>
          new Set(shas.filter((sha) => consumed.has(sha))),
      ),
      moveBoundary: vi.fn(
        async (_u: string, _r: string, from: string | null, to: string) => {
          if (from !== boundary) return false;
          boundary = to;
          return true;
        },
      ),
      createDraftJobs: vi.fn(
        async (_u: string, _r: string, requests: DraftJobRequest[]) => {
          const keys = requests.map((r) => `${r.triggerSha}:${r.draftKind}`);
          // 한 트랜잭션: 하나라도 겹치면 아무것도 만들지 않음
          if (keys.some((key) => triggerKeys.has(key))) {
            return { status: 'duplicate' as const };
          }
          for (const key of keys) triggerKeys.add(key);
          for (const sha of requests[0].commitShas) consumed.add(sha);
          return {
            status: 'created' as const,
            jobs: requests.map((_, i) => ({
              draftId: `d${i + 1}`,
              jobId: `j${i + 1}`,
            })),
          };
        },
      ),
      recordFailure: vi.fn(
        async (record: { triggerSha: string; draftKind: string }) => {
          const key = `${record.triggerSha}:${record.draftKind}`;
          if (triggerKeys.has(key)) return 'duplicate' as const;
          triggerKeys.add(key);
          return 'recorded' as const;
        },
      ),
    });
    return { deps, getBoundary: () => boundary };
  };

  it('재전송(끝까지 본 뒤): 경계가 이미 푸시 끝이라 no_commits 행이 작업의 trigger_sha 와 충돌 → duplicate', async () => {
    const commits = [commit(0), commit(1), commit(2), commit(3, '[comdraft]')];
    const { deps, getBoundary } = redeliveryDeps(commits);

    expect(await runAutoDraft(target(), push('c3'), deps)).toEqual({
      status: 'started',
      jobIds: ['j1'],
    });
    expect(getBoundary()).toBe('c3');

    expect(
      await runAutoDraft(
        target({ boundarySha: getBoundary() }),
        push('c3'),
        deps,
      ),
    ).toEqual({ status: 'duplicate' });
    expect(deps.createDraftJobs).toHaveBeenCalledTimes(1);
    expect(deps.recordFailure).toHaveBeenCalledWith(
      expect.objectContaining({ errorCode: 'no_commits', triggerSha: 'c3' }),
    );
  });

  it('재전송(20개에서 잘린 뒤): 경계는 그대로, 쓴 커밋은 사용됨으로 빠지고 같은 트리거라 duplicate', async () => {
    const commits = [
      commit(0),
      ...Array.from({ length: 25 }, (_, i) =>
        commit(i + 1, i === 24 ? '[comdraft]' : undefined),
      ),
    ];
    const { deps, getBoundary } = redeliveryDeps(commits);

    await runAutoDraft(target(), push('c25'), deps);
    expect(deps.moveBoundary).not.toHaveBeenCalled();
    expect(getBoundary()).toBe(OLD);

    expect(await runAutoDraft(target(), push('c25'), deps)).toEqual({
      status: 'duplicate',
    });
    // 두 번째 계산은 c21~c25 만 묶음으로 봄
    expect(deps.createDraftJobs).toHaveBeenLastCalledWith(
      'u1',
      'r1',
      [
        expect.objectContaining({
          commitShas: ['c25', 'c24', 'c23', 'c22', 'c21'],
        }),
      ],
      'en',
    );
    // 남은 커밋을 끝까지 봐서 선점했다가 duplicate 로 되돌림 → 경계는 그대로
    expect(getBoundary()).toBe(OLD);
  });

  it('재전송(comlog post log): 종류별 실패 행이 두 작업의 trigger_sha 와 충돌 → duplicate', async () => {
    const commits = [commit(0), commit(1), commit(2), commit(3, '[comdraft]')];
    const { deps, getBoundary } = redeliveryDeps(commits);
    const both = push('c3', { targets: { post: true, log: true } });

    expect(await runAutoDraft(target({}, true), both, deps)).toEqual({
      status: 'started',
      jobIds: ['j1', 'j2'],
    });

    expect(
      await runAutoDraft(
        target({ boundarySha: getBoundary() }, true),
        both,
        deps,
      ),
    ).toEqual({ status: 'duplicate' });
    expect(deps.createDraftJobs).toHaveBeenCalledTimes(1);
    expect(deps.recordFailure).toHaveBeenCalledWith(
      expect.objectContaining({ triggerSha: 'c3', draftKind: 'post' }),
    );
    expect(deps.recordFailure).toHaveBeenCalledWith(
      expect.objectContaining({ triggerSha: 'c3', draftKind: 'comlog' }),
    );
    expect(deps.recordBacklog).not.toHaveBeenCalled();
  });

  describe('comlog', () => {
    const both = { targets: { post: true, log: true } };

    it('comlog 켬 + [comdraft] → 회차 작업 하나, draftKind comlog, postType worklog, length short', async () => {
      const deps = makeDeps();
      const out = await runAutoDraft(
        target({}, true),
        // 트리거의 톤·길이 단어는 회차에 쓰지 않음
        push('c3', { tone: 'friendly', length: 'long' }),
        deps,
      );
      expect(out).toEqual({ status: 'started', jobIds: ['j1'] });
      expect(deps.findConsumedShas).toHaveBeenCalledWith(
        'u1',
        'r1',
        ['c1', 'c2', 'c3'],
        'comlog',
      );
      expect(deps.createDraftJobs).toHaveBeenCalledWith(
        'u1',
        'r1',
        [
          expect.objectContaining({
            draftKind: 'comlog',
            commitShas: ['c3', 'c2', 'c1'],
            triggerSha: 'c3',
            source: 'commit_trigger',
            boundaryClaimed: true,
            options: {
              ...DEFAULT_PROMPT_OPTIONS,
              model: 'haiku',
              postType: 'worklog',
              length: 'short',
            },
          }),
        ],
        'en',
      );
      expect(deps.startRunner).toHaveBeenCalledWith({
        jobId: 'j1',
        githubToken: 'tok',
      });
    });

    it('comlog 켬 + post log → 같은 commitShas 로 작업 두 개, requests 길이 2 로 한 번 호출', async () => {
      const deps = makeDeps();
      const out = await runAutoDraft(
        target({}, true),
        push('c3', { ...both, tone: 'friendly' }),
        deps,
      );
      expect(out).toEqual({ status: 'started', jobIds: ['j1', 'j2'] });
      expect(deps.findConsumedShas).toHaveBeenCalledWith(
        'u1',
        'r1',
        ['c1', 'c2', 'c3'],
        'both',
      );
      expect(deps.createDraftJobs).toHaveBeenCalledTimes(1);
      const requests = vi.mocked(deps.createDraftJobs).mock.calls[0][2];
      expect(requests).toHaveLength(2);
      expect(requests[0]).toMatchObject({
        draftKind: 'post',
        commitShas: ['c3', 'c2', 'c1'],
        triggerSha: 'c3',
        boundaryClaimed: true,
        options: { tone: 'friendly' },
      });
      expect(requests[1]).toMatchObject({
        draftKind: 'comlog',
        commitShas: ['c3', 'c2', 'c1'],
        triggerSha: 'c3',
        boundaryClaimed: true,
        options: {
          tone: DEFAULT_PROMPT_OPTIONS.tone,
          postType: 'worklog',
          length: 'short',
        },
      });
      expect(deps.startRunner).toHaveBeenCalledTimes(2);
      expect(deps.moveBoundary).toHaveBeenCalledTimes(1);
    });

    it('comlog 끔 + post log → 일반 글 하나', async () => {
      const deps = makeDeps();
      const out = await runAutoDraft(target(), push('c3', both), deps);
      expect(out).toEqual({ status: 'started', jobIds: ['j1'] });
      expect(deps.createDraftJobs).toHaveBeenCalledWith(
        'u1',
        'r1',
        [expect.objectContaining({ draftKind: 'post' })],
        'en',
      );
    });

    it('저장된 기본 옵션이 worklog 여도 일반 글 작업은 기본 글 종류로 (회차만 worklog)', async () => {
      const deps = makeDeps();
      const saved = {
        ...DEFAULT_PROMPT_OPTIONS,
        model: 'haiku' as const,
        postType: 'worklog' as const,
      };
      await runAutoDraft(
        target({ options: saved }, true),
        push('c3', both),
        deps,
      );
      const requests = vi.mocked(deps.createDraftJobs).mock.calls[0][2];
      expect(requests.map((r) => [r.draftKind, r.options.postType])).toEqual([
        ['post', DEFAULT_PROMPT_OPTIONS.postType],
        ['comlog', 'worklog'],
      ]);
    });

    it('comlog 끔 + 저장된 worklog → 일반 글 작업이 worklog 로 돌지 않음', async () => {
      const deps = makeDeps();
      await runAutoDraft(
        target({
          options: {
            ...DEFAULT_PROMPT_OPTIONS,
            model: 'haiku',
            postType: 'worklog',
          },
        }),
        push('c3'),
        deps,
      );
      expect(deps.createDraftJobs).toHaveBeenCalledWith(
        'u1',
        'r1',
        [
          expect.objectContaining({
            draftKind: 'post',
            options: expect.objectContaining({
              postType: DEFAULT_PROMPT_OPTIONS.postType,
            }),
          }),
        ],
        'en',
      );
    });

    it('20개에서 잘린 회차 작업은 경계를 선점하지 않았으므로 boundaryClaimed false', async () => {
      const commits = Array.from({ length: 25 }, (_, i) => commit(i + 1));
      const deps = makeDeps({
        compare: vi.fn(async () => ({ status: 'ok' as const, commits })),
      });
      await runAutoDraft(target({}, true), push('c25'), deps);
      expect(deps.createDraftJobs).toHaveBeenCalledWith(
        'u1',
        'r1',
        [expect.objectContaining({ boundaryClaimed: false })],
        'en',
      );
    });

    it('createDraftJobs 가 too_many_active → 둘 다 없음, 종류별 실패 행 2개', async () => {
      const deps = makeDeps({
        createDraftJobs: vi.fn(async () => ({
          status: 'too_many_active' as const,
        })),
      });
      const out = await runAutoDraft(target({}, true), push('c3', both), deps);
      expect(out).toEqual({ status: 'skipped', errorCode: 'too_many_active' });
      expect(deps.startRunner).not.toHaveBeenCalled();
      expect(deps.recordFailure).toHaveBeenCalledTimes(2);
      expect(deps.recordFailure).toHaveBeenCalledWith(
        expect.objectContaining({
          draftKind: 'post',
          errorCode: 'too_many_active',
        }),
      );
      expect(deps.recordFailure).toHaveBeenCalledWith(
        expect.objectContaining({
          draftKind: 'comlog',
          errorCode: 'too_many_active',
          options: expect.objectContaining({ postType: 'worklog' }),
        }),
      );
      // 회차가 막혔으므로 선점한 묶음을 그대로 밀린 커밋으로 남기고 경계는 되돌리지 않음
      expect(deps.recordBacklog).toHaveBeenCalledWith('u1', 'r1', [
        'c1',
        'c2',
        'c3',
      ]);
      expect(deps.moveBoundary).toHaveBeenCalledTimes(1);
      expect(deps.moveBoundary).toHaveBeenCalledWith('u1', 'r1', OLD, 'c3');
      // 범위를 다시 계산하지 않음
      expect(deps.compare).toHaveBeenCalledTimes(1);
    });

    it('선점 뒤 rate_limited 로 막힌 회차: 경계를 되돌리지 않고(옛 경계로 돌아가는 틈 없음) 밀린 커밋을 실패 행보다 먼저', async () => {
      const deps = makeDeps({
        createDraftJobs: vi.fn(async () => ({
          status: 'rate_limited' as const,
        })),
      });
      const out = await runAutoDraft(target({}, true), push('c3'), deps);
      expect(out).toEqual({ status: 'skipped', errorCode: 'rate_limited' });
      expect(deps.moveBoundary).not.toHaveBeenCalledWith('u1', 'r1', 'c3', OLD);
      expect(deps.moveBoundary).toHaveBeenCalledTimes(1);
      expect(deps.recordBacklog).toHaveBeenCalledWith('u1', 'r1', [
        'c1',
        'c2',
        'c3',
      ]);
      expect(
        vi.mocked(deps.recordBacklog).mock.invocationCallOrder[0],
      ).toBeLessThan(vi.mocked(deps.recordFailure).mock.invocationCallOrder[0]);
    });

    it('선점 뒤 막혔는데 밀린 커밋 기록이 실패하면 경계를 되돌리고 오류를 던짐 (실패 행 없음)', async () => {
      const deps = makeDeps({
        createDraftJobs: vi.fn(async () => ({
          status: 'too_many_active' as const,
        })),
        recordBacklog: vi.fn(async () => {
          throw new Error('db');
        }),
      });
      await expect(
        runAutoDraft(target({}, true), push('c3'), deps),
      ).rejects.toThrow('db');
      expect(deps.moveBoundary).toHaveBeenLastCalledWith('u1', 'r1', 'c3', OLD);
      expect(deps.recordFailure).not.toHaveBeenCalled();
    });

    it('20개에서 잘려 선점하지 않은 묶음이 막히면 범위 전부를 다시 계산해 밀린 커밋으로, 경계는 푸시 끝', async () => {
      const commits = Array.from({ length: 25 }, (_, i) => commit(i + 1));
      const deps = makeDeps({
        compare: vi.fn(async () => ({ status: 'ok' as const, commits })),
        createDraftJobs: vi.fn(async () => ({
          status: 'too_many_active' as const,
        })),
      });
      await runAutoDraft(target({}, true), push('c25'), deps);
      expect(deps.recordBacklog).toHaveBeenCalledWith(
        'u1',
        'r1',
        commits.map((c) => c.sha),
      );
      expect(deps.moveBoundary).toHaveBeenCalledTimes(1);
      expect(deps.moveBoundary).toHaveBeenCalledWith('u1', 'r1', OLD, 'c25');
    });

    const quotaGate = () =>
      vi.fn(async () => ({
        status: 'quota_exhausted' as const,
        resetsAt: 'x',
      }));

    it('회차 트리거가 quota_exceeded 로 막히면 범위 커밋 전부 backlog + 경계가 headSha 로', async () => {
      const deps = makeDeps({
        gate: quotaGate(),
        compare: vi.fn(async () => ({
          status: 'ok' as const,
          commits: [
            commit(1),
            commit(2),
            commit(3, '[comdraft]'),
            commit(4),
            commit(5),
          ],
        })),
      });
      const out = await runAutoDraft(
        target({}, true),
        push('c3', {}, 'c5'),
        deps,
      );
      expect(out).toEqual({ status: 'skipped', errorCode: 'quota_exceeded' });
      expect(deps.recordFailure).toHaveBeenCalledWith(
        expect.objectContaining({
          draftKind: 'comlog',
          errorCode: 'quota_exceeded',
        }),
      );
      expect(deps.compare).toHaveBeenCalledWith(expect.anything(), OLD, 'c5');
      expect(deps.recordBacklog).toHaveBeenCalledWith('u1', 'r1', [
        'c1',
        'c2',
        'c3',
        'c4',
        'c5',
      ]);
      expect(deps.moveBoundary).toHaveBeenCalledTimes(1);
      expect(deps.moveBoundary).toHaveBeenCalledWith('u1', 'r1', OLD, 'c5');
      expect(deps.createDraftJobs).not.toHaveBeenCalled();
    });

    it('post log 가 quota_exceeded 로 막혀도 회차 쪽 커밋을 backlog 로 남김', async () => {
      const deps = makeDeps({ gate: quotaGate() });
      await runAutoDraft(target({}, true), push('c3', both), deps);
      expect(deps.recordFailure).toHaveBeenCalledTimes(2);
      expect(deps.recordBacklog).toHaveBeenCalledWith('u1', 'r1', [
        'c1',
        'c2',
        'c3',
      ]);
      expect(deps.moveBoundary).toHaveBeenCalledWith('u1', 'r1', OLD, 'c3');
    });

    it('post 만인 트리거가 quota_exceeded → backlog 없음, 경계 그대로', async () => {
      const deps = makeDeps({ gate: quotaGate() });
      const out = await runAutoDraft(
        target({}, true),
        push('c3', { targets: { post: true, log: false } }),
        deps,
      );
      expect(out).toEqual({ status: 'skipped', errorCode: 'quota_exceeded' });
      expect(deps.recordFailure).toHaveBeenCalledTimes(1);
      expect(deps.recordFailure).toHaveBeenCalledWith(
        expect.objectContaining({ draftKind: 'post' }),
      );
      expect(deps.recordBacklog).not.toHaveBeenCalled();
      expect(deps.moveBoundary).not.toHaveBeenCalled();
      expect(deps.compare).not.toHaveBeenCalled();
    });

    it('no_preset 으로 막힌 회차 트리거 → backlog 없음', async () => {
      const deps = makeDeps();
      const out = await runAutoDraft(
        target({ prompt: '' }, true),
        push('c3'),
        deps,
      );
      expect(out).toEqual({ status: 'skipped', errorCode: 'no_preset' });
      expect(deps.recordBacklog).not.toHaveBeenCalled();
      expect(deps.moveBoundary).not.toHaveBeenCalled();
    });

    it('github_reauth 로 막힌 회차 트리거 → backlog 없음', async () => {
      const deps = makeDeps({
        gate: vi.fn(async () => ({ status: 'github_reauth' as const })),
      });
      await runAutoDraft(target({}, true), push('c3'), deps);
      expect(deps.recordBacklog).not.toHaveBeenCalled();
      expect(deps.moveBoundary).not.toHaveBeenCalled();
    });

    it('25개 범위에서 막힘 → backlog 25개 (20개 제한 없음)', async () => {
      const commits = Array.from({ length: 25 }, (_, i) =>
        commit(i + 1, i === 24 ? '[comdraft]' : undefined),
      );
      const deps = makeDeps({
        gate: quotaGate(),
        compare: vi.fn(async () => ({ status: 'ok' as const, commits })),
      });
      await runAutoDraft(target({}, true), push('c25'), deps);
      expect(deps.recordBacklog).toHaveBeenCalledWith(
        'u1',
        'r1',
        commits.map((c) => c.sha),
      );
      expect(deps.moveBoundary).toHaveBeenCalledWith('u1', 'r1', OLD, 'c25');
    });

    it('막힌 뒤 범위 계산이 anchor_missing 이면 실패 행만 남김', async () => {
      const deps = makeDeps({
        gate: quotaGate(),
        compare: vi.fn(async () => ({ status: 'anchor_missing' as const })),
      });
      const out = await runAutoDraft(target({}, true), push('c3'), deps);
      expect(out).toEqual({ status: 'skipped', errorCode: 'quota_exceeded' });
      expect(deps.recordBacklog).not.toHaveBeenCalled();
      expect(deps.moveBoundary).not.toHaveBeenCalled();
    });

    it('밀린 커밋은 실패 행보다 먼저 기록', async () => {
      const deps = makeDeps({ gate: quotaGate() });
      await runAutoDraft(target({}, true), push('c3'), deps);
      const backlogAt = vi.mocked(deps.recordBacklog).mock
        .invocationCallOrder[0];
      const boundaryAt = vi.mocked(deps.moveBoundary).mock
        .invocationCallOrder[0];
      const failureAt = vi.mocked(deps.recordFailure).mock
        .invocationCallOrder[0];
      expect(backlogAt).toBeLessThan(failureAt);
      expect(boundaryAt).toBeLessThan(failureAt);
    });

    it('범위 계산(compare)이 한 번 던지면 다시 시도해 밀린 커밋을 기록', async () => {
      const commits = [commit(1), commit(2), commit(3, '[comdraft]')];
      const compare = vi
        .fn<RunDeps['compare']>()
        .mockRejectedValueOnce(new Error('github'))
        .mockResolvedValue({ status: 'ok', commits });
      const deps = makeDeps({ gate: quotaGate(), compare });
      vi.mocked(reportError).mockClear();

      const out = await runAutoDraft(target({}, true), push('c3'), deps);
      expect(out).toEqual({ status: 'skipped', errorCode: 'quota_exceeded' });
      expect(compare).toHaveBeenCalledTimes(2);
      expect(deps.recordBacklog).toHaveBeenCalledWith('u1', 'r1', [
        'c1',
        'c2',
        'c3',
      ]);
      expect(deps.moveBoundary).toHaveBeenCalledWith('u1', 'r1', OLD, 'c3');
      expect(reportError).not.toHaveBeenCalled();
    });

    it('밀린 커밋 기록(recordBacklog)이 한 번 던져도 다시 시도', async () => {
      const recordBacklog = vi
        .fn<RunDeps['recordBacklog']>()
        .mockRejectedValueOnce(new Error('db'))
        .mockResolvedValue(undefined);
      const deps = makeDeps({ gate: quotaGate(), recordBacklog });

      await runAutoDraft(target({}, true), push('c3'), deps);
      expect(recordBacklog).toHaveBeenCalledTimes(2);
      expect(deps.moveBoundary).toHaveBeenCalledWith('u1', 'r1', OLD, 'c3');
    });

    it('다시 시도해도 실패하면 backlog-failed 로 보고하고 실제 사유로 실패 행을 남김 (커밋 메시지 없음)', async () => {
      const compare = vi
        .fn<RunDeps['compare']>()
        .mockRejectedValue(new Error('github'));
      const deps = makeDeps({ gate: quotaGate(), compare });
      vi.mocked(reportError).mockClear();

      const out = await runAutoDraft(
        target({}, true),
        push('c3', {}, 'c5'),
        deps,
      );
      expect(out).toEqual({ status: 'skipped', errorCode: 'quota_exceeded' });
      expect(compare).toHaveBeenCalledTimes(2);
      expect(reportError).toHaveBeenCalledTimes(1);
      expect(reportError).toHaveBeenCalledWith(
        expect.any(Error),
        'auto-draft.backlog-failed',
        { repositoryId: 'r1', boundary: OLD, headSha: 'c5' },
      );
      expect(deps.recordBacklog).not.toHaveBeenCalled();
      expect(deps.moveBoundary).not.toHaveBeenCalled();
      expect(deps.recordFailure).toHaveBeenCalledWith(
        expect.objectContaining({
          draftKind: 'comlog',
          errorCode: 'quota_exceeded',
        }),
      );
    });

    it.each([
      ['behind', 'c5', 'c3'],
      ['identical', 'c3', 'c3'],
    ])(
      '막힌 회차 트리거의 푸시가 경계보다 앞서지 않으면(%s) 경계를 되돌리지 않고 backlog 없음',
      async (_, boundary, head) => {
        const deps = makeDeps({
          gate: quotaGate(),
          // GitHub compare 는 identical·behind 를 커밋 없는 ok 로 돌려줌
          compare: vi.fn(async () => ({ status: 'ok' as const, commits: [] })),
        });
        const out = await runAutoDraft(
          target({ boundarySha: boundary }, true),
          push(head),
          deps,
        );
        expect(out).toEqual({
          status: 'skipped',
          errorCode: 'quota_exceeded',
        });
        expect(deps.compare).toHaveBeenCalledWith(
          expect.anything(),
          boundary,
          head,
        );
        expect(deps.recordBacklog).not.toHaveBeenCalled();
        expect(deps.moveBoundary).not.toHaveBeenCalled();
      },
    );

    it('범위 커밋이 모두 건너뛸 커밋이어도 푸시가 앞서 있으면 경계는 푸시 끝으로', async () => {
      const deps = makeDeps({
        gate: quotaGate(),
        compare: vi.fn(async () => ({
          status: 'ok' as const,
          commits: [commit(1, '[comdraft]')],
        })),
        listExcludedShas: vi.fn(async () => new Map([['c1', 'user' as const]])),
      });
      await runAutoDraft(target({}, true), push('c1'), deps);
      expect(deps.recordBacklog).not.toHaveBeenCalled();
      expect(deps.moveBoundary).toHaveBeenCalledWith('u1', 'r1', OLD, 'c1');
    });

    it('post log 중 회차 실행기 시작 실패 → 경계 유지, 회차 작업 runner_unavailable', async () => {
      const deps = makeDeps({
        startRunner: vi.fn(async ({ jobId }: { jobId: string }) => {
          if (jobId === 'j2') throw new Error('down');
        }),
      });
      const out = await runAutoDraft(target({}, true), push('c3', both), deps);
      expect(out).toEqual({ status: 'started', jobIds: ['j1'] });
      expect(deps.failJob).toHaveBeenCalledTimes(1);
      expect(deps.failJob).toHaveBeenCalledWith('j2', 'runner_unavailable');
      // 선점만 하고 되돌리지 않음
      expect(deps.moveBoundary).toHaveBeenCalledTimes(1);
      expect(deps.moveBoundary).toHaveBeenCalledWith('u1', 'r1', OLD, 'c3');
      expect(deps.recordFailure).not.toHaveBeenCalled();
    });

    it('둘 다 시작 실패 → 경계 원위치', async () => {
      const deps = makeDeps({
        startRunner: vi.fn(async () => {
          throw new Error('down');
        }),
      });
      const out = await runAutoDraft(target({}, true), push('c3', both), deps);
      expect(out).toEqual({
        status: 'skipped',
        errorCode: 'runner_unavailable',
      });
      expect(deps.failJob).toHaveBeenCalledWith('j1', 'runner_unavailable');
      expect(deps.failJob).toHaveBeenCalledWith('j2', 'runner_unavailable');
      expect(deps.moveBoundary).toHaveBeenLastCalledWith('u1', 'r1', 'c3', OLD);
      expect(deps.recordBacklog).not.toHaveBeenCalled();
      // 경계를 지나가지 않았으므로 선점 표시를 지운 뒤 실패 처리
      expect(deps.clearBoundaryClaim).toHaveBeenCalledWith(['j1', 'j2']);
      expect(
        vi.mocked(deps.clearBoundaryClaim).mock.invocationCallOrder[0],
      ).toBeLessThan(vi.mocked(deps.failJob).mock.invocationCallOrder[0]);
    });

    it('하나라도 시작했거나 선점하지 않았으면 선점 표시를 그대로 둠', async () => {
      const partial = makeDeps({
        startRunner: vi.fn(async ({ jobId }: { jobId: string }) => {
          if (jobId === 'j2') throw new Error('down');
        }),
      });
      await runAutoDraft(target({}, true), push('c3', both), partial);
      expect(partial.clearBoundaryClaim).not.toHaveBeenCalled();

      const capped = makeDeps({
        compare: vi.fn(async () => ({
          status: 'ok' as const,
          commits: Array.from({ length: 25 }, (_, i) => commit(i + 1)),
        })),
        startRunner: vi.fn(async () => {
          throw new Error('down');
        }),
      });
      await runAutoDraft(target({}, true), push('c25'), capped);
      expect(capped.clearBoundaryClaim).not.toHaveBeenCalled();
      expect(capped.moveBoundary).not.toHaveBeenCalled();
    });

    it('listExcludedShas 에 backlog 가 있으면 묶음에서 빠짐 (다음 트리거)', async () => {
      const deps = makeDeps({
        listExcludedShas: vi.fn(
          async () =>
            new Map<string, 'backlog'>([
              ['c1', 'backlog'],
              ['c2', 'backlog'],
            ]),
        ),
      });
      const out = await runAutoDraft(target({}, true), push('c3'), deps);
      expect(out).toEqual({ status: 'started', jobIds: ['j1'] });
      expect(deps.createDraftJobs).toHaveBeenCalledWith(
        'u1',
        'r1',
        [expect.objectContaining({ commitShas: ['c3'] })],
        'en',
      );
    });
  });

  it('실패 기록이 duplicate 이면 duplicate', async () => {
    const deps = makeDeps({
      recordFailure: vi.fn(async () => 'duplicate' as const),
    });
    const out = await runAutoDraft(target({ prompt: '' }), push('c3'), deps);
    expect(out).toEqual({ status: 'duplicate' });
  });
});

describe('recordUnexpectedFailure', () => {
  it('트리거 옵션을 합친 internal 실패 행을 남김', async () => {
    const deps = makeDeps();
    await recordUnexpectedFailure(
      target(),
      push('c3', { length: 'long' }),
      deps,
    );
    expect(deps.recordFailure).toHaveBeenCalledWith({
      userId: 'u1',
      repositoryId: 'r1',
      triggerSha: 'c3',
      errorCode: 'internal',
      prompt: '프리셋',
      options: expect.objectContaining({ length: 'long', model: 'haiku' }),
      locale: 'en',
      draftKind: 'post',
    });
  });

  it('comlog post log 면 종류마다 internal 실패 행', async () => {
    const deps = makeDeps();
    await recordUnexpectedFailure(
      target({}, true),
      push('c3', { targets: { post: true, log: true } }),
      deps,
    );
    expect(deps.recordFailure).toHaveBeenCalledTimes(2);
    expect(deps.recordFailure).toHaveBeenCalledWith(
      expect.objectContaining({ errorCode: 'internal', draftKind: 'post' }),
    );
    expect(deps.recordFailure).toHaveBeenCalledWith(
      expect.objectContaining({
        errorCode: 'internal',
        draftKind: 'comlog',
        options: expect.objectContaining({ postType: 'worklog' }),
      }),
    );
  });

  it('이미 같은 트리거 행이 있으면(duplicate) 조용히 끝냄', async () => {
    const deps = makeDeps({
      recordFailure: vi.fn(async () => 'duplicate' as const),
    });
    await expect(
      recordUnexpectedFailure(target(), push('c3'), deps),
    ).resolves.toBeUndefined();
  });
});
