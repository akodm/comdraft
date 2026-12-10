import 'server-only';
import { and, eq, isNull } from 'drizzle-orm';
import { getAutoDraftRepo } from '@/lib/auto-draft/store';
import { fetchRepoPrivacy, fetchRepoSnapshot } from '@/lib/comlog/github';
import { consumeComlogGithubCheck } from '@/lib/comlog/github-limit';
import { buildInitialProject } from '@/lib/comlog/initial-project';
import {
  buildProjectUpdate,
  type ComlogProjectPatch,
} from '@/lib/comlog/patch';
import { mergeTechStack } from '@/lib/comlog/rules';
import { db } from '@/lib/db';
import {
  comlogProject,
  githubRepository,
  image,
  type ComlogProjectRow,
} from '@/lib/db/schema';
import { reportError } from '@/lib/observability/report-error';
import type { AuthorDisplaySettings } from '@/lib/posts/author-display';

/**
 * comlog 프로젝트 저장소 계층
 * - 사용자 + 저장소별 한 행, 모든 함수는 userId 로 소유를 확인함
 */

export type { ComlogProjectPatch } from '@/lib/comlog/patch';

const projectWhere = (userId: string, repositoryId: string) =>
  and(
    eq(comlogProject.userId, userId),
    eq(comlogProject.repositoryId, repositoryId),
  );

export async function getComlogProject(
  userId: string,
  repositoryId: string,
): Promise<ComlogProjectRow | null> {
  const [row] = await db
    .select()
    .from(comlogProject)
    .where(projectWhere(userId, repositoryId))
    .limit(1);

  return row ?? null;
}

export async function refreshRepositoryPrivacy(
  repositoryId: string,
  isPrivate: boolean,
): Promise<void> {
  await db
    .update(githubRepository)
    .set({ isPrivate })
    .where(eq(githubRepository.id, repositoryId));
}

// 저장소를 등록하지 않았으면 오류 (호출부가 이미 소유를 확인했어야 함)
const requireRepo = async (userId: string, repositoryId: string) => {
  const repo = await getAutoDraftRepo(userId, repositoryId);

  if (!repo) {
    throw new Error('comlog: repository not registered');
  }

  return repo;
};

/**
 * comlog 켜기
 * - 행이 없으면 저장소 정보로 만들고, 있으면 enabled 만 올림 (회차는 그대로)
 * - 두 경우 모두 저장소 공개 여부를 최신으로 맞춤
 */
export async function enableComlog(
  userId: string,
  repositoryId: string,
): Promise<ComlogProjectRow> {
  const repo = await requireRepo(userId, repositoryId);
  const snapshot = await fetchRepoSnapshot(repo);

  await refreshRepositoryPrivacy(repositoryId, snapshot.isPrivate);

  const existing = await getComlogProject(userId, repositoryId);

  if (existing) {
    if (existing.enabled) return existing;

    const [row] = await db
      .update(comlogProject)
      .set({ enabled: true })
      .where(projectWhere(userId, repositoryId))
      .returning();

    return row ?? existing;
  }

  // 비공개 저장소는 GitHub 링크를 처음부터 끔
  const [created] = await db
    .insert(comlogProject)
    .values({
      id: crypto.randomUUID(),
      userId,
      repositoryId,
      showGithubLink: !snapshot.isPrivate,
      ...buildInitialProject(snapshot),
    })
    .onConflictDoNothing()
    .returning();

  // 동시에 켜서 다른 요청이 먼저 만든 경우
  const row = created ?? (await getComlogProject(userId, repositoryId));

  if (!row) throw new Error('comlog: project not created');

  return row;
}

export async function disableComlog(
  userId: string,
  repositoryId: string,
): Promise<void> {
  await db
    .update(comlogProject)
    .set({ enabled: false })
    .where(projectWhere(userId, repositoryId));
}

// 대표 이미지는 본인 이미지만 (null 은 자동 이미지로 되돌림)
const ownsImage = async (userId: string, imageId: string) => {
  const [row] = await db
    .select({ id: image.id })
    .from(image)
    .where(and(eq(image.id, imageId), eq(image.userId, userId)))
    .limit(1);

  return Boolean(row);
};

const isPrivateRepo = async (repositoryId: string) => {
  const [row] = await db
    .select({ isPrivate: githubRepository.isPrivate })
    .from(githubRepository)
    .where(eq(githubRepository.id, repositoryId))
    .limit(1);

  return row?.isPrivate ?? true;
};

export async function updateComlogProject(
  userId: string,
  repositoryId: string,
  patch: ComlogProjectPatch,
): Promise<'ok' | 'not_found' | 'invalid'> {
  const current = await getComlogProject(userId, repositoryId);

  if (!current) return 'not_found';

  const update = buildProjectUpdate(current, patch);

  if (!update) return 'invalid';

  if (update.coverImageId && !(await ownsImage(userId, update.coverImageId))) {
    return 'invalid';
  }

  // 비공개 저장소는 GitHub 링크를 켤 수 없음
  if (update.showGithubLink && (await isPrivateRepo(repositoryId))) {
    return 'invalid';
  }

  if (Object.keys(update).length > 0) {
    await db
      .update(comlogProject)
      .set(update)
      .where(projectWhere(userId, repositoryId));
  }

  return 'ok';
}

// 회차에서 나온 기술을 스택에 합침 (사용자가 지운 것은 제외)
export async function mergeProjectTech(
  userId: string,
  repositoryId: string,
  tags: string[],
): Promise<void> {
  const current = await getComlogProject(userId, repositoryId);

  if (!current) return;

  const techStack = mergeTechStack(
    current.techStack,
    current.removedTech,
    tags,
  );

  if (techStack.join('\n') === current.techStack.join('\n')) return;

  await db
    .update(comlogProject)
    .set({ techStack })
    .where(projectWhere(userId, repositoryId));
}

// 첫 회차를 게시할 때만 작성자 표시를 채움 (author_set_at 이 null 일 때)
export async function setProjectAuthorIfUnset(
  userId: string,
  repositoryId: string,
  author: AuthorDisplaySettings,
): Promise<void> {
  await db
    .update(comlogProject)
    .set({
      authorDisplay: author.mode,
      authorNickname: author.nickname,
      showAuthorProfile: author.showProfile,
      authorSetAt: new Date(),
    })
    .where(
      and(
        projectWhere(userId, repositoryId),
        isNull(comlogProject.authorSetAt),
      ),
    );
}

// 공개 여부만 GitHub 와 맞춤 (조회에 실패하면 기존 값 유지)
export async function refreshProjectRepoPrivacy(
  userId: string,
  repositoryId: string,
): Promise<void> {
  try {
    // 반복 호출로 설치 단위 GitHub 한도를 다 쓰지 않게, 한도를 넘으면 저장된 값으로 진행
    if (!(await consumeComlogGithubCheck(userId))) return;

    const repo = await getAutoDraftRepo(userId, repositoryId);

    if (!repo) return;

    const isPrivate = await fetchRepoPrivacy(repo);

    await refreshRepositoryPrivacy(repositoryId, isPrivate);
  } catch (error) {
    reportError(error, 'comlog.refresh-repo-privacy', { repositoryId });
  }
}
