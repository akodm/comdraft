import 'server-only';
import {
  and,
  arrayOverlaps,
  eq,
  desc,
  inArray,
  isNull,
  or,
  sql,
  type SQL,
} from 'drizzle-orm';
import type { ExcludedCommitReason } from '@/lib/db/schema/auto-draft';
import type { DraftPromptStatus } from '@/lib/db/schema/draft';
import { overwriteWhere, uniqueShas } from '@/lib/auto-draft/exclusion';
import { getBranchHead, type AutoDraftRepo } from '@/lib/auto-draft/github';
import type { ConsumedScope } from '@/lib/auto-draft/trigger';
import { db } from '@/lib/db';
import {
  account,
  comlogProject,
  draftPrompt,
  githubInstallation,
  githubRepository,
  repositoryAutoDraft,
  repositoryExcludedCommit,
  user,
  userRepository,
} from '@/lib/db/schema';
import type { JobTransaction } from '@/lib/generation/jobs';
import {
  DEFAULT_PROMPT_OPTIONS,
  parsePromptOptions,
  type PromptOptions,
} from '@/lib/studio/options';
import { reportError } from '@/lib/observability/report-error';

/**
 * 자동 초안 설정·경계·제외 커밋 저장소 계층
 * - 커밋 메시지는 저장하지 않고 SHA 만 보관
 */

// 자동 초안 기본 옵션 (글 길이만 짧게)
const DEFAULT_AUTO_DRAFT_OPTIONS: PromptOptions = {
  ...DEFAULT_PROMPT_OPTIONS,
  length: 'short',
};

export interface AutoDraftSetting {
  enabled: boolean;
  prompt: string;
  options: PromptOptions;
  // 자동 초안(일반 글)을 게시할 때 번역 요청을 기본으로 켤지
  translate: boolean;
  boundarySha: string | null;
}

export interface PushTarget {
  userId: string;
  repositoryId: string;
  // account.accountId (providerId 'github')
  githubAccountId: string;
  user: { id: string; role: string; bannedAt: Date | null };
  repo: AutoDraftRepo;
  // 이 저장소에 comlog 를 켰는지 (트리거가 만들 초안 종류를 정함)
  comlogEnabled: boolean;
  setting: {
    prompt: string;
    options: PromptOptions;
    translate: boolean;
    boundarySha: string | null;
  };
}

// 저장된 옵션 컬럼을 옵션 객체로 (잘못된 값이면 자동 초안 기본값)
const toOptions = (row: {
  tone: string;
  postType: string;
  length: string;
  requiredBlocks: string[];
  model: string;
}): PromptOptions => {
  return parsePromptOptions(row) ?? DEFAULT_AUTO_DRAFT_OPTIONS;
};

// 사용자가 등록한 저장소의 GitHub 조회 정보 (등록하지 않았으면 null)
export async function getAutoDraftRepo(
  userId: string,
  repositoryId: string,
): Promise<AutoDraftRepo | null> {
  const [row] = await db
    .select({
      installationId: githubInstallation.installationId,
      owner: githubRepository.ownerLogin,
      name: githubRepository.name,
      branch: userRepository.branch,
    })
    .from(userRepository)
    .innerJoin(
      githubRepository,
      eq(githubRepository.id, userRepository.repositoryId),
    )
    .innerJoin(
      githubInstallation,
      eq(githubInstallation.id, githubRepository.installationId),
    )
    .where(
      and(
        eq(userRepository.userId, userId),
        eq(userRepository.repositoryId, repositoryId),
      ),
    )
    .limit(1);

  return row ?? null;
}

// 자동 초안 설정 (행이 없으면 null)
export async function getAutoDraftSetting(
  userId: string,
  repositoryId: string,
): Promise<AutoDraftSetting | null> {
  const [row] = await db
    .select()
    .from(repositoryAutoDraft)
    .where(
      and(
        eq(repositoryAutoDraft.userId, userId),
        eq(repositoryAutoDraft.repositoryId, repositoryId),
      ),
    )
    .limit(1);

  if (!row) return null;

  return {
    enabled: row.enabled,
    prompt: row.prompt,
    options: toOptions(row),
    translate: row.translate,
    boundarySha: row.boundarySha,
  };
}

// 요청 문구와 기본 옵션 저장 (행이 없으면 꺼진 상태로 생성)
export async function saveAutoDraftSetting(
  userId: string,
  repositoryId: string,
  values: { prompt: string; options: PromptOptions; translate: boolean },
): Promise<void> {
  const columns = {
    prompt: values.prompt,
    translate: values.translate,
    tone: values.options.tone,
    postType: values.options.postType,
    length: values.options.length,
    requiredBlocks: values.options.requiredBlocks,
    model: values.options.model,
  };

  await db
    .insert(repositoryAutoDraft)
    .values({ userId, repositoryId, ...columns })
    .onConflictDoUpdate({
      target: [repositoryAutoDraft.userId, repositoryAutoDraft.repositoryId],
      set: columns,
    });
}

/**
 * 자동 초안 켜기/끄기
 * - 처음 켤 때(경계 없음)만 추적 브랜치 최신 커밋을 경계로 잡아 과거 커밋은 대상에서 제외
 * - 끌 때와 다시 켤 때는 경계를 유지
 * - unavailable: 최신 커밋을 못 구함(빈 저장소·브랜치 없음·GitHub 오류), 이때는 켜지 않음
 */
export async function setAutoDraftEnabled(
  userId: string,
  repositoryId: string,
  enabled: boolean,
): Promise<'ok' | 'not_found' | 'unavailable'> {
  const repo = await getAutoDraftRepo(userId, repositoryId);

  if (!repo) return 'not_found';

  const existing = await getAutoDraftSetting(userId, repositoryId);
  let head: string | null = null;

  // 경계가 없을 때만 최신 커밋을 구함
  if (enabled && !existing?.boundarySha) {
    try {
      head = await getBranchHead(repo);
    } catch (error) {
      reportError(error, 'auto-draft.branch-head', { repositoryId });
      return 'unavailable';
    }

    if (head === null) return 'unavailable';
  }

  // 켜기/끄기는 enabled 만 갱신 (동시에 움직인 경계를 되돌리지 않음)
  await db
    .insert(repositoryAutoDraft)
    .values({ userId, repositoryId, enabled })
    .onConflictDoUpdate({
      target: [repositoryAutoDraft.userId, repositoryAutoDraft.repositoryId],
      set: { enabled },
    });

  // 경계는 비어 있을 때만 채움
  if (head !== null) {
    await db
      .update(repositoryAutoDraft)
      .set({ boundarySha: head })
      .where(
        and(
          eq(repositoryAutoDraft.userId, userId),
          eq(repositoryAutoDraft.repositoryId, repositoryId),
          isNull(repositoryAutoDraft.boundarySha),
        ),
      );
  }

  return 'ok';
}

// 경계를 fromSha 일 때만 toSha 로 옮김 (동시 실행 방지), 바뀐 행이 있으면 true
export async function moveBoundary(
  userId: string,
  repositoryId: string,
  fromSha: string | null,
  toSha: string,
): Promise<boolean> {
  const updated = await db
    .update(repositoryAutoDraft)
    .set({ boundarySha: toSha })
    .where(
      and(
        eq(repositoryAutoDraft.userId, userId),
        eq(repositoryAutoDraft.repositoryId, repositoryId),
        sql`${repositoryAutoDraft.boundarySha} is not distinct from ${fromSha}`,
      ),
    )
    .returning({ userId: repositoryAutoDraft.userId });

  return updated.length > 0;
}

// 사용자가 직접 고른 기준점으로 경계를 덮어씀 (이전 경계와 무관), 바뀐 행이 있으면 true
export async function setBoundary(
  userId: string,
  repositoryId: string,
  sha: string,
): Promise<boolean> {
  const updated = await db
    .update(repositoryAutoDraft)
    .set({ boundarySha: sha })
    .where(
      and(
        eq(repositoryAutoDraft.userId, userId),
        eq(repositoryAutoDraft.repositoryId, repositoryId),
      ),
    )
    .returning({ userId: repositoryAutoDraft.userId });

  return updated.length > 0;
}

// 제외한 커밋 SHA 와 사유
export async function listExcludedShas(
  userId: string,
  repositoryId: string,
): Promise<Map<string, ExcludedCommitReason>> {
  const rows = await db
    .select({
      sha: repositoryExcludedCommit.sha,
      reason: repositoryExcludedCommit.reason,
    })
    .from(repositoryExcludedCommit)
    .where(
      and(
        eq(repositoryExcludedCommit.userId, userId),
        eq(repositoryExcludedCommit.repositoryId, repositoryId),
      ),
    );

  return new Map(rows.map((row) => [row.sha, row.reason]));
}

// 커밋을 "사용됨" 으로 보는 자동 초안 작업 상태 (실패한 작업의 커밋은 다시 대상이 됨)
const CONSUMING_STATUSES: DraftPromptStatus[] = [
  'queued',
  'running',
  'awaiting_input',
  'completed',
];

/**
 * 사용됨 범위별 작업 행 조건 (상태·초안 작성 작업 조건은 findConsumedShas 가 함께 씀)
 * - post_trigger: 일반 글 자동 초안(commit_trigger) 작업 (지금 규칙)
 * - comlog: 회차 작업 (트리거·스튜디오 직접 모두)
 * - both: 둘의 합
 */
export function consumedScopeCondition(scope: ConsumedScope): SQL {
  const postTrigger = and(
    eq(draftPrompt.source, 'commit_trigger'),
    eq(draftPrompt.draftKind, 'post'),
  ) as SQL;
  const comlog = eq(draftPrompt.draftKind, 'comlog');

  if (scope === 'post_trigger') return postTrigger;
  if (scope === 'comlog') return comlog;
  return or(postTrigger, comlog) as SQL;
}

/**
 * 주어진 SHA 중 이 사용자·저장소의 이전 작업에 이미 쓴 것 (범위는 consumedScopeCondition)
 * - 진행 중·되묻기·완료 작업만 (실패한 작업은 커밋을 놓아줌), commit_shas 로 판정
 * - 초안 작성 작업(kind = 'draft')만 셈 (빈칸 채우기 작업은 draft_kind 가 기본값 post 라 섞이면 안 됨)
 * - 범위 SHA 와 겹치는 행만 읽어 쌓인 이력 전체를 보지 않음
 */
export async function findConsumedShas(
  userId: string,
  repositoryId: string,
  shas: string[],
  scope: ConsumedScope,
  // 작업 생성 트랜잭션 안에서 다시 확인할 때는 그 트랜잭션
  executor: typeof db | JobTransaction = db,
): Promise<Set<string>> {
  if (shas.length === 0) return new Set();

  const rows = await executor
    .select({ commitShas: draftPrompt.commitShas })
    .from(draftPrompt)
    .where(
      and(
        eq(draftPrompt.userId, userId),
        eq(draftPrompt.repositoryId, repositoryId),
        eq(draftPrompt.kind, 'draft'),
        consumedScopeCondition(scope),
        inArray(draftPrompt.status, CONSUMING_STATUSES),
        arrayOverlaps(draftPrompt.commitShas, shas),
      ),
    );
  const wanted = new Set(shas);

  return new Set(
    rows.flatMap((row) => row.commitShas).filter((sha) => wanted.has(sha)),
  );
}

/**
 * 이 사용자·저장소의 회차 작업(출처 무관, 진행 중·되묻기·완료)이 쓴 커밋 전체
 * - 회차 화면의 커밋 목록 "회차에 사용됨" 표시용 (화면이 어떤 커밋을 불러왔는지 서버는 모르므로 범위 없이)
 * - 조건은 findConsumedShas 의 comlog 범위와 같음
 */
export async function listComlogUsedShas(
  userId: string,
  repositoryId: string,
): Promise<string[]> {
  const rows = await db
    .select({ commitShas: draftPrompt.commitShas })
    .from(draftPrompt)
    .where(
      and(
        eq(draftPrompt.userId, userId),
        eq(draftPrompt.repositoryId, repositoryId),
        eq(draftPrompt.kind, 'draft'),
        consumedScopeCondition('comlog'),
        inArray(draftPrompt.status, CONSUMING_STATUSES),
      ),
    );

  return [...new Set(rows.flatMap((row) => row.commitShas))];
}

// 초안의 최근 완료된 초안 작성 작업이 쓴 커밋 (커밋 줄의 "이 초안에 반영됨" 표시용, 없으면 빈 배열)
export async function getAppliedShas(
  userId: string,
  draftId: string,
): Promise<string[]> {
  const [row] = await db
    .select({ commitShas: draftPrompt.commitShas })
    .from(draftPrompt)
    .where(
      and(
        eq(draftPrompt.userId, userId),
        eq(draftPrompt.draftId, draftId),
        eq(draftPrompt.kind, 'draft'),
        eq(draftPrompt.status, 'completed'),
      ),
    )
    .orderBy(desc(draftPrompt.createdAt))
    .limit(1);

  return row?.commitShas ?? [];
}

// 커밋을 자동 초안 대상에서 제외 (이미 제외된 SHA 는 무시, 단 밀린 커밋을 사용자가 제외하면 user 로 바뀜: overwriteWhere)
export async function excludeCommits(
  userId: string,
  repositoryId: string,
  shas: string[],
  reason: ExcludedCommitReason,
): Promise<void> {
  // 한 문장 안의 중복 SHA 는 ON CONFLICT DO UPDATE 가 거부함
  const unique = uniqueShas(shas);

  if (unique.length === 0) return;

  const insert = db
    .insert(repositoryExcludedCommit)
    .values(unique.map((sha) => ({ userId, repositoryId, sha, reason })));
  const setWhere = overwriteWhere(reason);

  if (!setWhere) {
    await insert.onConflictDoNothing();
    return;
  }

  await insert.onConflictDoUpdate({
    target: [
      repositoryExcludedCommit.userId,
      repositoryExcludedCommit.repositoryId,
      repositoryExcludedCommit.sha,
    ],
    set: { reason },
    setWhere,
  });
}

// 회차를 만들지 못해 밀린 커밋으로 남김 (이미 제외 목록에 있으면 그 사유를 그대로 둠)
export async function recordBacklog(
  userId: string,
  repositoryId: string,
  shas: string[],
): Promise<void> {
  await excludeCommits(userId, repositoryId, shas, 'backlog');
}

// 경계를 되돌린 작업의 "경계 선점" 표시를 지움 (실행기를 하나도 시작하지 못해 되돌린 경우)
export async function clearBoundaryClaim(jobIds: string[]): Promise<void> {
  if (jobIds.length === 0) return;

  await db
    .update(draftPrompt)
    .set({ boundaryClaimed: false })
    .where(inArray(draftPrompt.id, jobIds));
}

// 제외한 커밋을 다시 대상으로 되돌림
export async function restoreCommit(
  userId: string,
  repositoryId: string,
  sha: string,
): Promise<void> {
  await db
    .delete(repositoryExcludedCommit)
    .where(
      and(
        eq(repositoryExcludedCommit.userId, userId),
        eq(repositoryExcludedCommit.repositoryId, repositoryId),
        eq(repositoryExcludedCommit.sha, sha),
      ),
    );
}

// GitHub 저장소 id 로 등록된 저장소 행 id (등록되지 않았으면 null)
export async function findRepositoryIdByGithubRepoId(
  githubRepoId: number,
): Promise<string | null> {
  const [row] = await db
    .select({ id: githubRepository.id })
    .from(githubRepository)
    .where(eq(githubRepository.githubRepoId, githubRepoId))
    .limit(1);

  return row?.id ?? null;
}

// push 된 저장소·브랜치를 추적하면서 자동 초안이 켜진 연결
export async function findPushTargets(
  githubRepoId: number,
  branch: string,
): Promise<PushTarget[]> {
  const rows = await db
    .select({
      userId: userRepository.userId,
      repositoryId: userRepository.repositoryId,
      githubAccountId: account.accountId,
      userRole: user.role,
      userBannedAt: user.bannedAt,
      installationId: githubInstallation.installationId,
      owner: githubRepository.ownerLogin,
      name: githubRepository.name,
      branch: userRepository.branch,
      prompt: repositoryAutoDraft.prompt,
      tone: repositoryAutoDraft.tone,
      postType: repositoryAutoDraft.postType,
      length: repositoryAutoDraft.length,
      requiredBlocks: repositoryAutoDraft.requiredBlocks,
      model: repositoryAutoDraft.model,
      translate: repositoryAutoDraft.translate,
      boundarySha: repositoryAutoDraft.boundarySha,
      comlogEnabled: comlogProject.enabled,
    })
    .from(userRepository)
    .innerJoin(
      githubRepository,
      eq(githubRepository.id, userRepository.repositoryId),
    )
    .innerJoin(
      githubInstallation,
      eq(githubInstallation.id, githubRepository.installationId),
    )
    .innerJoin(
      repositoryAutoDraft,
      and(
        eq(repositoryAutoDraft.userId, userRepository.userId),
        eq(repositoryAutoDraft.repositoryId, userRepository.repositoryId),
      ),
    )
    .innerJoin(user, eq(user.id, userRepository.userId))
    // comlog 프로젝트 행이 없으면 꺼진 것
    .leftJoin(
      comlogProject,
      and(
        eq(comlogProject.userId, userRepository.userId),
        eq(comlogProject.repositoryId, userRepository.repositoryId),
      ),
    )
    .innerJoin(
      account,
      and(eq(account.userId, user.id), eq(account.providerId, 'github')),
    )
    .where(
      and(
        eq(githubRepository.githubRepoId, githubRepoId),
        eq(userRepository.branch, branch),
        eq(repositoryAutoDraft.enabled, true),
      ),
    );

  return rows.map((row) => ({
    userId: row.userId,
    repositoryId: row.repositoryId,
    githubAccountId: row.githubAccountId,
    user: { id: row.userId, role: row.userRole, bannedAt: row.userBannedAt },
    repo: {
      installationId: row.installationId,
      owner: row.owner,
      name: row.name,
      branch: row.branch,
    },
    comlogEnabled: row.comlogEnabled === true,
    setting: {
      prompt: row.prompt,
      options: toOptions(row),
      translate: row.translate,
      boundarySha: row.boundarySha,
    },
  }));
}

/**
 * 추적 브랜치가 바뀌었을 때 경계를 새 브랜치 최신 커밋으로 다시 잡음
 * - 자동 초안 행이 없으면 아무것도 하지 않음, 최신 커밋을 못 구하면(빈 브랜치 등) 경계를 비움
 */
export async function resetBoundaryForBranch(
  userId: string,
  repositoryId: string,
): Promise<void> {
  const setting = await getAutoDraftSetting(userId, repositoryId);

  if (!setting) return;

  const repo = await getAutoDraftRepo(userId, repositoryId);
  let head: string | null = null;

  try {
    head = repo ? await getBranchHead(repo) : null;
  } catch (error) {
    reportError(error, 'auto-draft.branch-head', { repositoryId });
    head = null;
  }

  await db
    .update(repositoryAutoDraft)
    .set({ boundarySha: head })
    .where(
      and(
        eq(repositoryAutoDraft.userId, userId),
        eq(repositoryAutoDraft.repositoryId, repositoryId),
      ),
    );
}
