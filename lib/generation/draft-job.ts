import 'server-only';
import { asc, eq } from 'drizzle-orm';
import { getAiGenerationSetting } from '@/lib/admin/service-setting';
import { findConsumedShas } from '@/lib/auto-draft/store';
import { consumedScopeFor } from '@/lib/auto-draft/trigger';
import { db } from '@/lib/db';
import {
  draft,
  draftPrompt,
  draftReferenceLink,
  type DraftPromptSource,
} from '@/lib/db/schema';
import { toCodeInputMeta } from '@/lib/generation/code-input';
import type { GenerationCodeInput } from '@/lib/generation/contract';
import {
  expireStaleJobs,
  isActiveJobConflict,
  isTriggerDuplicateConflict,
  reserveGenerationSlot,
  type JobTransaction,
} from '@/lib/generation/jobs';
import { getUserQuota } from '@/lib/generation/quota-queries';
import {
  getGenerationBlock,
  type GenerationBlock,
} from '@/lib/generation/service-block';
import type { GenerationSlotStatus } from '@/lib/generation/slot';
import type { Locale } from '@/lib/i18n/config';
import {
  getGithubUserToken,
  GithubUserTokenError,
} from '@/lib/github/user-api';
import type { DraftKind, PromptOptions } from '@/lib/studio/options';

/**
 * 초안 작업 생성과 사용자 단위 검사 (스튜디오 요청과 커밋 웹훅 공용)
 * - 'use server' 파일에 두면 export 가 전부 서버 액션이 되므로 별도 모듈로 둠
 */

// 작업을 만들 때 시간당 요청 수·동시 진행 수에 걸린 이유
export type SlotRejection = Exclude<GenerationSlotStatus, 'ok'>;

// 작업 만들기 결과 (초안 작성과 빈칸 채우기 공용)
export type CreateJobResult<T> =
  | ({ status: 'created' } & T)
  | { status: 'busy' }
  | { status: SlotRejection };

export interface ParsedRequest {
  prompt: string;
  options: PromptOptions;
  commitShas: string[];
  codeInputs: GenerationCodeInput[];
  referenceUrls: string[];
  draftId: string | null;
}

// 초안 작업 요청: 사용자 요청 값 + 요청 출처 (자동 초안은 트리거 커밋 SHA 로 중복을 막음)
export interface DraftJobRequest extends ParsedRequest {
  source: DraftPromptSource;
  triggerSha: string | null;
  // 초안 종류 (새 초안이면 draft.kind 로 저장, 작업 행에도 남김)
  draftKind: DraftKind;
  // 이 작업이 자동 초안 경계를 먼저 가져갔는지 (실패 때 되돌릴 대상 표시)
  boundaryClaimed: boolean;
  // 새 초안의 게시 창 번역 체크박스 기본값 (자동 초안만 지정, 없으면 false)
  translateOnPublish?: boolean;
}

// 초안 작업 만들기 결과
// - duplicate: 같은 트리거 SHA 로 이미 만듦
// - overlap: 자동 초안 커밋 중 일부를 다른 작업이 먼저 씀 (묶음을 다시 계산해야 함)
export type CreateDraftJobResult =
  | CreateJobResult<{
      draftId: string;
      jobId: string;
    }>
  | { status: 'duplicate' }
  | { status: 'overlap' };

// 여러 작업을 한꺼번에 만든 결과 (jobs 는 요청 순서 그대로)
export type CreateDraftJobsResult =
  | CreateJobResult<{
      jobs: Array<{ draftId: string; jobId: string }>;
    }>
  | { status: 'duplicate' }
  | { status: 'overlap' };

// 요청 하나에 붙인 새 id (기존 초안이면 그 id)
interface PlannedJob {
  request: DraftJobRequest;
  draftId: string;
  jobId: string;
}

/**
 * 자동 초안 요청의 커밋이 이미 다른 작업에 쓰였는지 (사용자 잠금을 잡은 트랜잭션 안에서)
 * - 범위는 만들 초안 종류로 정함 (post log 면 두 범위의 합)
 * - 스튜디오 요청은 확인하지 않음 (지금 동작 유지)
 */
const hasTriggerOverlap = async (
  tx: JobTransaction,
  userId: string,
  repositoryId: string,
  requests: DraftJobRequest[],
): Promise<boolean> => {
  const triggered = requests.filter(
    (request) => request.source === 'commit_trigger',
  );

  if (triggered.length === 0) return false;

  const shas = [...new Set(triggered.flatMap((request) => request.commitShas))];
  const scope = consumedScopeFor(triggered.map((request) => request.draftKind));
  const consumed = await findConsumedShas(
    userId,
    repositoryId,
    shas,
    scope,
    tx,
  );

  return consumed.size > 0;
};

// 작업 하나 INSERT (새 초안이면 초안과 참고 링크도 함께)
const insertDraftJob = async (
  tx: JobTransaction,
  userId: string,
  repositoryId: string,
  { request, draftId, jobId }: PlannedJob,
  locale: Locale,
): Promise<void> => {
  // 요청 시점의 참고 링크 (작성기는 이 목록만 읽음)
  let referenceUrls = request.referenceUrls;

  if (request.draftId) {
    // 최근 수정순 목록의 맨 위로 올림
    await tx
      .update(draft)
      .set({ updatedAt: new Date() })
      .where(eq(draft.id, draftId));

    const links = await tx
      .select({ url: draftReferenceLink.url })
      .from(draftReferenceLink)
      .where(eq(draftReferenceLink.draftId, draftId))
      .orderBy(asc(draftReferenceLink.createdAt), asc(draftReferenceLink.id));
    referenceUrls = links.map((link) => link.url);
  } else {
    await tx.insert(draft).values({
      id: draftId,
      userId,
      repositoryId,
      kind: request.draftKind,
      translateOnPublish: request.translateOnPublish === true,
    });

    if (request.referenceUrls.length > 0) {
      await tx.insert(draftReferenceLink).values(
        request.referenceUrls.map((url) => ({
          id: crypto.randomUUID(),
          draftId,
          url,
        })),
      );
    }
  }

  await tx.insert(draftPrompt).values({
    id: jobId,
    userId,
    draftId,
    prompt: request.prompt,
    tone: request.options.tone,
    postType: request.options.postType,
    length: request.options.length,
    requiredBlocks: request.options.requiredBlocks,
    model: request.options.model,
    commitShas: request.commitShas,
    // 이름·줄 수만 저장 (코드 원문은 작성기 요청 본문으로만 보냄)
    codeInputs: toCodeInputMeta(request.codeInputs),
    referenceUrls,
    locale,
    repositoryId,
    source: request.source,
    triggerSha: request.triggerSha,
    draftKind: request.draftKind,
    boundaryClaimed: request.boundaryClaimed,
  });
};

// 한 트리거로 함께 만든 새 초안 두 개를 서로 짝으로 연결 (post log, 상세 페이지 링크용)
const pairNewDrafts = async (
  tx: JobTransaction,
  planned: PlannedJob[],
): Promise<void> => {
  const created = planned.filter(({ request }) => request.draftId === null);

  if (created.length !== 2) return;

  const [first, second] = created;
  await tx
    .update(draft)
    .set({ pairedDraftId: second.draftId })
    .where(eq(draft.id, first.draftId));
  await tx
    .update(draft)
    .set({ pairedDraftId: first.draftId })
    .where(eq(draft.id, second.draftId));
};

/**
 * 작업(queued) 여러 개를 한 트랜잭션에서 만들고 초안 id 와 작업 id 반환 (요청 순서)
 * - 사용자 잠금을 잡고 시간당 요청 수·동시 진행 수가 요청 수만큼 남았는지 센 뒤 INSERT
 *   (한도에 걸리면 아무것도 만들지 않고 rate_limited·too_many_active)
 * - 같은 초안에 진행 중인 작업이 있으면 유일 인덱스에 걸려 'busy'
 * - 같은 트리거 SHA·종류로 이미 만든 작업이 있으면 유일 인덱스에 걸려 'duplicate' (하나라도 걸리면 전부 취소)
 * - 자동 초안은 사용자 잠금을 잡은 뒤 커밋이 이미 다른 작업에 쓰였는지 다시 확인해 'overlap'
 *   (거의 동시에 온 두 트리거가 같은 커밋 묶음으로 초안을 두 번 만들지 않게)
 */
export const createDraftJobs = async (
  userId: string,
  repositoryId: string,
  requests: DraftJobRequest[],
  locale: Locale,
): Promise<CreateDraftJobsResult> => {
  const planned: PlannedJob[] = requests.map((request) => ({
    request,
    draftId: request.draftId ?? crypto.randomUUID(),
    jobId: crypto.randomUUID(),
  }));

  try {
    const slot = await db.transaction(async (tx) => {
      const reserved = await reserveGenerationSlot(tx, userId, requests.length);

      if (reserved !== 'ok') {
        return reserved;
      }

      if (await hasTriggerOverlap(tx, userId, repositoryId, requests)) {
        return 'overlap';
      }

      for (const job of planned) {
        await insertDraftJob(tx, userId, repositoryId, job, locale);
      }

      await pairNewDrafts(tx, planned);

      return reserved;
    });

    if (slot !== 'ok') {
      return { status: slot };
    }
  } catch (error) {
    if (isActiveJobConflict(error)) {
      return { status: 'busy' };
    }

    if (isTriggerDuplicateConflict(error)) {
      return { status: 'duplicate' };
    }

    throw error;
  }

  return {
    status: 'created',
    jobs: planned.map(({ draftId, jobId }) => ({ draftId, jobId })),
  };
};

// 작업 하나 만들기 (createDraftJobs 의 1개짜리, 스튜디오 요청용)
export const createDraftJob = async (
  userId: string,
  repositoryId: string,
  request: DraftJobRequest,
  locale: Locale,
): Promise<CreateDraftJobResult> => {
  const result = await createDraftJobs(userId, repositoryId, [request], locale);

  if (result.status !== 'created') {
    return result;
  }

  const [job] = result.jobs;

  return { status: 'created', ...job };
};

// 작업을 만들기 전 사용자 단위 검사 결과 (통과하면 실행기에 넘길 GitHub 토큰)
export type GenerationGateResult =
  | { status: 'ok'; githubToken: string }
  | { status: GenerationBlock }
  | { status: 'quota_exhausted'; resetsAt: string }
  | { status: 'quota_unavailable' }
  | { status: 'github_reauth' };

// 검사에 쓰는 세션 사용자 값 (bannedAt 은 세션 조회 때 DB 에서 함께 읽음)
export interface GateUser {
  id: string;
  bannedAt?: Date | null;
}

// AI 작성 중지·사용자 밴 확인 (새 요청과 되묻기 재개 공용, 막지 않으면 null)
export const checkGenerationBlock = async (
  user: GateUser,
): Promise<GenerationBlock | null> =>
  getGenerationBlock(await getAiGenerationSetting(), user.bannedAt);

/**
 * 작업을 만들기 전 사용자 단위 검사 (초안 작성과 빈칸 채우기 공용)
 * 1. AI 작성 중지 → 사용자 밴
 * 2. 멈춘 작업 시간 초과 처리 후 이번 주 할당량 (정책이 없거나 소진이면 거부)
 * 3. GitHub 토큰 (실행기 요청 형식에 필요)
 * - requestHeaders: 세션 요청의 헤더 (웹훅처럼 세션이 없으면 null)
 * - 시간당 요청 수와 동시 진행 수는 작업을 만드는 트랜잭션에서 잠금을 잡고 확인 (reserveGenerationSlot)
 *   → 시간 초과 처리를 여기서 먼저 끝내야 멈춘 작업이 진행 중으로 세지지 않음
 */
export const checkGenerationGate = async (
  user: GateUser,
  requestHeaders: Headers | null,
): Promise<GenerationGateResult> => {
  const userId = user.id;
  const block = await checkGenerationBlock(user);

  if (block) {
    return { status: block };
  }

  // 멈춘 작업(Lambda 비정상 종료)의 예상량이 계속 사용량으로 잡히지 않도록 먼저 시간 초과 처리
  await expireStaleJobs({ userId });

  const quota = await getUserQuota(userId);

  if (!quota) {
    return { status: 'quota_unavailable' };
  }

  if (quota.remaining <= 0) {
    return {
      status: 'quota_exhausted',
      resetsAt: quota.resetsAt.toISOString(),
    };
  }

  try {
    return {
      status: 'ok',
      githubToken: await getGithubUserToken(
        userId,
        requestHeaders ?? undefined,
      ),
    };
  } catch (error) {
    if (error instanceof GithubUserTokenError) {
      return { status: 'github_reauth' };
    }

    throw error;
  }
};
