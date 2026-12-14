import 'server-only';
import { desc, eq } from 'drizzle-orm';
import { computeAutoDraftBatch } from '@/lib/auto-draft/batch-server';
import { compareBranch, findEmptyCommits } from '@/lib/auto-draft/github';
import {
  clearBoundaryClaim,
  findConsumedShas,
  getAutoDraftSetting,
  listExcludedShas,
  moveBoundary,
  recordBacklog,
  type PushTarget,
} from '@/lib/auto-draft/store';
import {
  consumedScopeFor,
  mergeTriggerOptions,
  resolveTriggerKinds,
  shouldTranslateOnPublish,
  type ConsumedScope,
} from '@/lib/auto-draft/trigger';
import type { TriggerPush } from '@/lib/auto-draft/webhook';
import { db } from '@/lib/db';
import { draftPrompt } from '@/lib/db/schema';
import type { GenerationErrorCode } from '@/lib/generation/contract';
import {
  checkGenerationGate,
  createDraftJobs,
  type CreateDraftJobsResult,
  type DraftJobRequest,
  type GenerationGateResult,
} from '@/lib/generation/draft-job';
import { getGenerationRunner } from '@/lib/generation/get-runner';
import { failJob, isTriggerDuplicateConflict } from '@/lib/generation/jobs';
import { isModelAllowed } from '@/lib/generation/models';
import { DEFAULT_LOCALE, isLocale, type Locale } from '@/lib/i18n/config';
import {
  fitOptionsToKind,
  type DraftKind,
  type PromptOptions,
} from '@/lib/studio/options';
import { reportError } from '@/lib/observability/report-error';

/**
 * 커밋 트리거 자동 초안 실행 (웹훅이 after() 안에서 호출)
 * - 순서: 프리셋 → gate → 모델 → 묶음(경계...푸시 끝) → 경계 선점(끝까지 봤을 때만) → 작업 생성 → 실행기 시작
 * - 트리거는 웹훅이 고른 푸시의 가장 최신 [comdraft] 커밋 (PR·머지·squash 커밋 포함), 옵션과 trigger_sha 로 씀
 * - 끝까지 봤으면 작업을 만들기 전에 경계를 푸시 끝으로 먼저 옮겨(선점) 다른 트리거가 같은 커밋을 쓰지 않게 함
 *   → 작업을 만들지 못하거나 실행기를 시작하지 못하면 원래 경계로 되돌림
 * - 20개에서 잘렸으면 경계를 옮기지 않음 (쓴 커밋은 consumed 로 다음 계산에서 빠짐)
 * - 다른 트리거가 먼저 경계를 옮겼거나 같은 커밋을 썼으면 지금 경계로 다시 계산 (최대 3번)
 * - 시작 전에 막힌 경우는 초안 없이 실패 행(draft_prompt)만 남김 (커밋 메시지는 저장하지 않음)
 *
 * comlog (설계 §6, §8)
 * - 만들 초안 종류는 저장소의 comlog 사용 여부와 트리거 단어로 정함 (post / comlog / 둘 다)
 * - 둘 다면 묶음 계산·경계 선점은 한 번, 같은 커밋과 트리거 SHA 로 작업 두 개를 한 트랜잭션에서 만듦
 *   → 실행기는 각각 시작, 둘 다 시작하지 못했을 때만 경계를 되돌림
 * - 실패 행은 종류마다 남김 (종류별 유일 인덱스라 재전송은 duplicate)
 * - 회차를 만들 트리거가 할당량·속도 제한 등으로 시작 전에 막히면 범위 커밋 전부(20개 제한 없음)를
 *   밀린 커밋(backlog)으로 남기고 경계를 푸시 끝으로 옮김 → 다음 트리거는 새 커밋만 씀
 */

// 회차 트리거가 막혔을 때 밀린 커밋으로 남기는 실패 사유 (할당량·속도 제한·AI 작성 중지)
// → 설정 문제나 할 일이 없는 경우(no_preset, anchor_missing, no_commits, model_locked 등)는 해당 없음
export const BACKLOG_ERROR_CODES = [
  'quota_exceeded',
  'quota_unavailable',
  'rate_limited',
  'too_many_active',
  'service_paused',
] as const satisfies readonly GenerationErrorCode[];

const isBacklogErrorCode = (code: GenerationErrorCode): boolean =>
  (BACKLOG_ERROR_CODES as readonly GenerationErrorCode[]).includes(code);

export type RunOutcome =
  | { status: 'started'; jobIds: string[] }
  | { status: 'skipped'; errorCode: GenerationErrorCode }
  | { status: 'duplicate' };

// 초안 없이 남기는 실패 행 입력 (commitShas 는 비워 둠: 시작 전에 막힌 요청이라 쓰인 커밋이 없음)
export interface FailureRecord {
  userId: string;
  repositoryId: string;
  triggerSha: string;
  errorCode: GenerationErrorCode;
  prompt: string;
  options: PromptOptions;
  locale: Locale;
  draftKind: DraftKind;
}

export interface RunDeps {
  compare: typeof compareBranch;
  findEmptyCommits: typeof findEmptyCommits;
  findConsumedShas: typeof findConsumedShas;
  listExcludedShas: typeof listExcludedShas;
  gate: (
    user: PushTarget['user'],
    headers: Headers | null,
  ) => Promise<GenerationGateResult>;
  createDraftJobs: (
    userId: string,
    repositoryId: string,
    requests: DraftJobRequest[],
    locale: Locale,
  ) => Promise<CreateDraftJobsResult>;
  startRunner: (request: {
    jobId: string;
    githubToken: string;
  }) => Promise<void>;
  failJob: (jobId: string, errorCode: GenerationErrorCode) => Promise<unknown>;
  recordFailure: (record: FailureRecord) => Promise<'recorded' | 'duplicate'>;
  moveBoundary: typeof moveBoundary;
  // 범위 커밋을 밀린 커밋(제외 사유 backlog)으로 남김
  recordBacklog: typeof recordBacklog;
  // 경계를 되돌린 작업의 "경계 선점" 표시를 지움 (실패한 회차를 밀린 커밋으로 오인하지 않게)
  clearBoundaryClaim: typeof clearBoundaryClaim;
  // 지금 경계 (설정 행이 없으면 null)
  getBoundary: (userId: string, repositoryId: string) => Promise<string | null>;
  getLocale: (userId: string) => Promise<Locale>;
}

// 사용자의 가장 최근 요청 로케일 (없거나 알 수 없으면 기본값)
const getLatestLocale = async (userId: string): Promise<Locale> => {
  const [row] = await db
    .select({ locale: draftPrompt.locale })
    .from(draftPrompt)
    .where(eq(draftPrompt.userId, userId))
    .orderBy(desc(draftPrompt.createdAt))
    .limit(1);

  return isLocale(row?.locale) ? row.locale : DEFAULT_LOCALE;
};

// 실패 행 INSERT (같은 트리거 SHA 가 이미 있으면 duplicate)
const insertFailure = async (
  record: FailureRecord,
): Promise<'recorded' | 'duplicate'> => {
  try {
    await db.insert(draftPrompt).values({
      id: crypto.randomUUID(),
      userId: record.userId,
      draftId: null,
      repositoryId: record.repositoryId,
      kind: 'draft',
      source: 'commit_trigger',
      triggerSha: record.triggerSha,
      prompt: record.prompt,
      tone: record.options.tone,
      postType: record.options.postType,
      length: record.options.length,
      requiredBlocks: record.options.requiredBlocks,
      model: record.options.model,
      commitShas: [],
      locale: record.locale,
      draftKind: record.draftKind,
      status: 'failed',
      errorCode: record.errorCode,
      finishedAt: new Date(),
    });

    return 'recorded';
  } catch (error) {
    if (isTriggerDuplicateConflict(error)) return 'duplicate';

    throw error;
  }
};

export const defaultRunDeps: RunDeps = {
  compare: (repo, base, head) => compareBranch(repo, base, head),
  findEmptyCommits: (repo, shas) => findEmptyCommits(repo, shas),
  findConsumedShas: (userId, repositoryId, shas, scope) =>
    findConsumedShas(userId, repositoryId, shas, scope),
  listExcludedShas: (userId, repositoryId) =>
    listExcludedShas(userId, repositoryId),
  gate: (user, headers) => checkGenerationGate(user, headers),
  createDraftJobs: (userId, repositoryId, requests, locale) =>
    createDraftJobs(userId, repositoryId, requests, locale),
  startRunner: (request) => getGenerationRunner().start(request),
  failJob: (jobId, errorCode) => failJob(jobId, errorCode),
  recordFailure: insertFailure,
  moveBoundary: (userId, repositoryId, from, to) =>
    moveBoundary(userId, repositoryId, from, to),
  recordBacklog: (userId, repositoryId, shas) =>
    recordBacklog(userId, repositoryId, shas),
  clearBoundaryClaim: (jobIds) => clearBoundaryClaim(jobIds),
  getBoundary: async (userId, repositoryId) =>
    (await getAutoDraftSetting(userId, repositoryId))?.boundarySha ?? null,
  getLocale: getLatestLocale,
};

// gate 거부 상태 → 실패 코드 (quota_exhausted 만 이름이 다름)
const gateErrorCode = (
  status: Exclude<GenerationGateResult['status'], 'ok'>,
): GenerationErrorCode => {
  return status === 'quota_exhausted' ? 'quota_exceeded' : status;
};

// 작업 만들기 거부 상태 → 실패 코드 (busy 는 코드가 없어 too_many_active)
const slotErrorCode = (
  status: 'busy' | 'rate_limited' | 'too_many_active',
): GenerationErrorCode => {
  return status === 'busy' ? 'too_many_active' : status;
};

// 트리거로 만들 작업 하나의 종류와 옵션
interface PlannedKind {
  kind: DraftKind;
  options: PromptOptions;
}

/**
 * 종류별 옵션
 * - 일반 글: 저장소 기본 옵션 위에 트리거 단어(톤·글 종류·길이), worklog 는 고를 수 없어 기본 글 종류로
 * - 회차: 저장소 기본 옵션에 고정 옵션(worklog·short), 트리거 단어는 쓰지 않음
 */
const planKinds = (target: PushTarget, push: TriggerPush): PlannedKind[] => {
  const base = target.setting.options;

  return resolveTriggerKinds(
    target.comlogEnabled,
    push.trigger.options.targets,
  ).map((kind) => ({
    kind,
    // 일반 글에 저장된 worklog(회차 전용)는 기본 글 종류로 맞춤 → [comdraft] post 가 회차 형식으로 쓰이지 않게
    options: fitOptionsToKind(
      kind,
      kind === 'comlog'
        ? base
        : mergeTriggerOptions(base, push.trigger.options),
    ),
  }));
};

// 종류마다 실패 행을 남김 (하나라도 이미 있으면 재전송이라 duplicate)
const recordFailures = async (
  target: PushTarget,
  push: TriggerPush,
  plans: PlannedKind[],
  errorCode: GenerationErrorCode,
  locale: Locale,
  deps: Pick<RunDeps, 'recordFailure'>,
): Promise<'recorded' | 'duplicate'> => {
  let duplicate = false;

  for (const plan of plans) {
    const recorded = await deps.recordFailure({
      userId: target.userId,
      repositoryId: target.repositoryId,
      triggerSha: push.trigger.sha,
      errorCode,
      prompt: target.setting.prompt,
      options: plan.options,
      locale,
      draftKind: plan.kind,
    });
    if (recorded === 'duplicate') duplicate = true;
  }

  return duplicate ? 'duplicate' : 'recorded';
};

/**
 * 실행 중 예상 밖 오류가 났을 때 종류마다 internal 실패 행을 남김 (웹훅 after() 에서 호출)
 * - 같은 트리거 SHA·종류의 행(작업 행이나 실패 행)이 이미 있으면 그대로 둠
 */
export async function recordUnexpectedFailure(
  target: PushTarget,
  push: TriggerPush,
  deps: Pick<RunDeps, 'getLocale' | 'recordFailure'> = defaultRunDeps,
): Promise<void> {
  await recordFailures(
    target,
    push,
    planKinds(target, push),
    'internal',
    await deps.getLocale(target.userId),
    deps,
  );
}

export async function runAutoDraft(
  target: PushTarget,
  push: TriggerPush,
  deps: RunDeps = defaultRunDeps,
): Promise<RunOutcome> {
  const { userId, repositoryId, setting } = target;
  const plans = planKinds(target, push);
  const kinds = plans.map((plan) => plan.kind);
  const scope = consumedScopeFor(kinds);
  const locale = await deps.getLocale(userId);

  // 이 사유로 막혔을 때 밀린 커밋으로 남기는지 (회차를 만들 트리거 + 할당량·속도 제한 계열)
  const willBacklog = (errorCode: GenerationErrorCode) =>
    kinds.includes('comlog') && isBacklogErrorCode(errorCode);

  /**
   * 시작 전 실패: (밀린 커밋 기록 →) 종류마다 행을 남기고 결과로 변환
   * - backlogFrom: 막힌 시점의 경계 (회차가 할당량 등으로 막혔으면 여기서부터 밀린 커밋으로 남김)
   * - 밀린 커밋을 실패 행보다 먼저 기록 (제외 목록 INSERT 와 경계 CAS 는 여러 번 해도 결과가 같음)
   * - 밀린 커밋 기록이 끝내 실패해도 실제 사유로 실패 행은 남김 (보고는 recordRangeBacklogWithRetry 가 함)
   */
  const skip = async (
    errorCode: GenerationErrorCode,
    backlogFrom: string | null = null,
  ): Promise<RunOutcome> => {
    if (backlogFrom !== null && willBacklog(errorCode)) {
      await recordRangeBacklogWithRetry(target, push, deps, backlogFrom, scope);
    }

    const recorded = await recordFailures(
      target,
      push,
      plans,
      errorCode,
      locale,
      deps,
    );

    return recorded === 'duplicate'
      ? { status: 'duplicate' }
      : { status: 'skipped', errorCode };
  };

  if (setting.prompt.trim() === '') return skip('no_preset');
  // 경계가 없으면 범위를 알 수 없으므로 "제한 없음" 으로 보지 않음
  if (setting.boundarySha === null) return skip('anchor_missing');

  const gate = await deps.gate(target.user, null);
  if (gate.status !== 'ok') {
    return skip(gateErrorCode(gate.status), setting.boundarySha);
  }

  // 모델은 커밋 옵션으로 바꿀 수 없음
  if (!isModelAllowed(target.user.role, setting.options.model)) {
    return skip('model_locked');
  }

  const excluded = await deps.listExcludedShas(userId, repositoryId);
  let boundary = setting.boundarySha;

  for (let attempt = 1; ; attempt += 1) {
    const result = await tryStartBatch(target, push, deps, {
      boundary,
      excluded,
      plans,
      scope,
      willBacklog,
      locale,
      githubToken: gate.githubToken,
    });

    // 작업을 못 만들었으면 (선점한 범위를 이미 밀린 커밋으로 남긴 경우가 아니면) 지금 경계부터 밀린 커밋으로 봄
    if (result.status === 'skip') {
      return skip(result.errorCode, result.backlogRecorded ? null : boundary);
    }
    if (result.status !== 'conflict') return result;

    // 다른 트리거가 먼저 경계를 옮기거나 커밋을 썼음 → 지금 경계로 다시 계산
    if (attempt >= MAX_BATCH_ATTEMPTS) return skip('no_commits');

    const latest = await deps.getBoundary(userId, repositoryId);
    if (latest === null) return skip('anchor_missing');
    boundary = latest;
  }
}

/**
 * 막힌 회차 트리거의 범위 커밋(경계 다음 ~ 푸시 끝, 20개 제한 없음)을 밀린 커밋으로 남기고 경계를 푸시 끝으로
 * - 범위를 계산하지 못하면(anchor_missing) 실패 행만 남긴 채 그대로 둠
 * - 푸시 끝이 경계보다 앞서지 않으면(identical·behind) 아무것도 하지 않음
 * - 경계는 막힌 시점 값일 때만 옮김 (그 사이 다른 트리거가 옮겼으면 그쪽을 따름)
 */
async function recordRangeBacklog(
  target: PushTarget,
  push: TriggerPush,
  deps: RunDeps,
  boundary: string,
  scope: ConsumedScope,
): Promise<void> {
  const { userId, repositoryId } = target;
  const plan = await computeAutoDraftBatch(
    target.repo,
    {
      userId,
      repositoryId,
      boundarySha: boundary,
      endSha: push.headSha,
      excluded: await deps.listExcludedShas(userId, repositoryId),
      consumedScope: scope,
      limit: Infinity,
    },
    deps,
  );
  if (plan.status !== 'ok') return;
  // 푸시 끝이 경계보다 앞서지 않음(identical·behind: 늦게 온 웹훅·수동 재전송) → 경계를 옛 커밋으로 되돌리지 않음
  if (!isAheadRange(plan)) return;

  if (plan.batchShas.length > 0) {
    await deps.recordBacklog(userId, repositoryId, plan.batchShas);
  }
  await deps.moveBoundary(userId, repositoryId, boundary, push.headSha);
}

/**
 * 범위에 커밋이 하나라도 있는지 (푸시 끝이 경계보다 앞섬)
 * - 개수 제한 없이 계산한 묶음은 범위 커밋이 모두 묶음이나 건너뜀에 들어가므로 둘 다 비면 범위가 빈 것
 *   (compare 가 identical·behind 를 커밋 없는 ok 로 돌려줌)
 */
const isAheadRange = (plan: {
  batchShas: string[];
  skipped: Map<string, unknown>;
}) => plan.batchShas.length > 0 || plan.skipped.size > 0;

/**
 * 밀린 커밋 기록을 한 번 다시 시도 (GitHub compare 일시 오류 등)
 * - 웹훅은 이미 202 로 답해 GitHub 가 다시 보내지 않으므로, 여기서 포기하면 그 커밋이 다음 트리거 묶음에 섞임 (§2 실패 조건)
 *   → 다시 실패하면 전용 태그로 보고해 알아챌 수 있게 하고, 실패 행은 실제 사유로 남김
 * - 보고에는 식별자와 SHA 만 (커밋 메시지는 넣지 않음)
 */
async function recordRangeBacklogWithRetry(
  target: PushTarget,
  push: TriggerPush,
  deps: RunDeps,
  boundary: string,
  scope: ConsumedScope,
): Promise<void> {
  try {
    await recordRangeBacklog(target, push, deps, boundary, scope);
  } catch {
    try {
      await recordRangeBacklog(target, push, deps, boundary, scope);
    } catch (error) {
      reportError(error, 'auto-draft.backlog-failed', {
        repositoryId: target.repositoryId,
        boundary,
        headSha: push.headSha,
      });
    }
  }
}

// 다른 트리거와 겹쳤을 때 묶음을 다시 계산하는 최대 횟수
const MAX_BATCH_ATTEMPTS = 3;

interface BatchAttempt {
  boundary: string;
  excluded: ReadonlyMap<string, unknown>;
  plans: PlannedKind[];
  scope: ConsumedScope;
  willBacklog: (errorCode: GenerationErrorCode) => boolean;
  locale: Locale;
  githubToken: string;
}

type AttemptResult =
  | Exclude<RunOutcome, { status: 'skipped' }>
  | { status: 'skipped'; errorCode: 'runner_unavailable' }
  // backlogRecorded: 선점한 범위를 이미 밀린 커밋으로 남김 (경계는 푸시 끝 그대로)
  | {
      status: 'skip';
      errorCode: GenerationErrorCode;
      backlogRecorded?: boolean;
    }
  | { status: 'conflict' };

/**
 * 경계 하나로 묶음 계산 → 경계 선점 → 작업 생성 → 실행기 시작 (한 번의 시도)
 * - 다른 트리거가 먼저 경계를 옮겼거나(선점 실패) 묶음 커밋을 먼저 썼으면(overlap) conflict
 *   → 선점한 경계는 되돌린 뒤 반환
 */
async function tryStartBatch(
  target: PushTarget,
  push: TriggerPush,
  deps: RunDeps,
  {
    boundary,
    excluded,
    plans,
    scope,
    willBacklog,
    locale,
    githubToken,
  }: BatchAttempt,
): Promise<AttemptResult> {
  const { userId, repositoryId, setting } = target;
  const plan = await computeAutoDraftBatch(
    target.repo,
    {
      userId,
      repositoryId,
      boundarySha: boundary,
      endSha: push.headSha,
      excluded,
      consumedScope: scope,
    },
    deps,
  );
  if (plan.status !== 'ok') return { status: 'skip', errorCode: plan.status };

  // 웹훅 재전송이면 경계가 이미 푸시 끝이라 여기서 끝남 (작업 행과 trigger_sha 가 겹쳐 duplicate)
  const { batchShas } = plan;
  if (batchShas.length === 0) {
    return { status: 'skip', errorCode: 'no_commits' };
  }

  // 끝까지 봤을 때만 경계를 푸시 끝으로 선점 (건너뛴 커밋도 다시 보지 않음)
  // 20개에서 잘렸으면 경계는 그대로 → 남은 커밋은 다음 묶음, 쓴 커밋은 consumed 로 빠짐
  const claimTo = plan.exhausted ? push.headSha : null;

  if (
    claimTo !== null &&
    !(await deps.moveBoundary(userId, repositoryId, boundary, claimTo))
  ) {
    return { status: 'conflict' };
  }

  // 선점했을 때만 되돌림 (선점하지 않았으면 경계를 건드리지 않음)
  const revert = async () => {
    if (claimTo !== null) {
      await deps.moveBoundary(userId, repositoryId, claimTo, boundary);
    }
  };

  // 종류마다 같은 커밋(최신순)·트리거 SHA 로 요청
  const commitShas = [...batchShas].reverse();
  const requests: DraftJobRequest[] = plans.map(({ kind, options }) => ({
    prompt: setting.prompt,
    options,
    commitShas,
    codeInputs: [],
    referenceUrls: [],
    draftId: null,
    source: 'commit_trigger',
    triggerSha: push.trigger.sha,
    draftKind: kind,
    boundaryClaimed: claimTo !== null,
    translateOnPublish: shouldTranslateOnPublish(
      kind,
      push.trigger.options,
      setting.translate,
    ),
  }));

  let created: CreateDraftJobsResult;
  try {
    created = await deps.createDraftJobs(
      userId,
      repositoryId,
      requests,
      locale,
    );
  } catch (error) {
    // 되돌리기가 실패해도 원래 오류를 던짐 (원래 오류는 호출한 쪽이 보고)
    await revert().catch((revertError: unknown) =>
      reportError(revertError, 'auto-draft.revert-boundary', { repositoryId }),
    );
    throw error;
  }

  if (created.status === 'duplicate' || created.status === 'overlap') {
    await revert();

    return created.status === 'duplicate'
      ? { status: 'duplicate' }
      : { status: 'conflict' };
  }

  if (created.status !== 'created') {
    const errorCode = slotErrorCode(created.status);

    // 회차가 막혔고 끝까지 선점했으면 경계를 되돌리지 않고 이 묶음을 그대로 밀린 커밋으로 남김
    // (되돌렸다 다시 옮기면 그 사이 다른 트리거가 옛 경계로 같은 커밋을 가져갈 수 있음)
    if (claimTo !== null && willBacklog(errorCode)) {
      try {
        await deps.recordBacklog(userId, repositoryId, batchShas);
      } catch (error) {
        // 기록하지 못했으면 경계를 되돌려 재전송이 처음부터 다시 처리하게 함
        await revert().catch((revertError: unknown) =>
          reportError(revertError, 'auto-draft.revert-boundary', {
            repositoryId,
          }),
        );
        throw error;
      }

      return { status: 'skip', errorCode, backlogRecorded: true };
    }

    await revert();

    return { status: 'skip', errorCode };
  }

  const jobIds = created.jobs.map((job) => job.jobId);
  const failedJobIds: string[] = [];

  for (const jobId of jobIds) {
    try {
      await deps.startRunner({ jobId, githubToken });
    } catch (error) {
      reportError(error, 'auto-draft.start-runner', { jobId, repositoryId });
      failedJobIds.push(jobId);
    }
  }

  // 하나도 시작하지 못했을 때만 경계를 되돌림 (하나라도 시작했으면 그 작업이 커밋을 쓰고 있음)
  // 경계를 먼저 되돌려 failJob 이 실패해도 항상 복구
  const noneStarted = failedJobIds.length === jobIds.length;
  if (noneStarted && claimTo !== null) {
    await revert();
    // 경계를 지나가지 않았으므로 실패한 회차의 커밋을 밀린 커밋으로 남기지 않게 표시를 지움
    await deps.clearBoundaryClaim(jobIds);
  }

  // 작업 행이 이미 있으므로 실패 행을 따로 남기지 않음
  for (const jobId of failedJobIds) {
    await deps.failJob(jobId, 'runner_unavailable');
  }

  if (noneStarted) {
    return { status: 'skipped', errorCode: 'runner_unavailable' };
  }

  return {
    status: 'started',
    jobIds: jobIds.filter((jobId) => !failedJobIds.includes(jobId)),
  };
}
