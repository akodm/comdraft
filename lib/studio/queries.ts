import 'server-only';
import { cache } from 'react';
import { and, asc, desc, eq, sql } from 'drizzle-orm';
import type { JSONContent } from '@tiptap/core';
import {
  findConsumedShas,
  getAppliedShas,
  listExcludedShas,
} from '@/lib/auto-draft/store';
import { countOpenBacklog } from '@/lib/comlog/backlog';
import { getComlogProject } from '@/lib/comlog/store';
import type { ComlogVisibility } from '@/lib/comlog/rules';
import type { ComlogProjectStatus } from '@/lib/db/schema/comlog';
import { db } from '@/lib/db';
import {
  draft,
  draftPrompt,
  draftReferenceLink,
  githubRepository,
  post,
  postTranslation,
  user,
  userRepository,
  type DraftStatus,
  type PostVisibility,
} from '@/lib/db/schema';
import {
  DEFAULT_AUTHOR_DISPLAY,
  type AuthorDisplaySettings,
  type AuthorIdentity,
} from '@/lib/posts/author-display';
import { isLocale, type Locale } from '@/lib/i18n/config';
import { originalTranslationOf } from '@/lib/posts/translation-sql';
import { isTranslationEnabled } from '@/lib/translation/rules';
import { isDraftDocument } from '@/lib/studio/draft-content';
import {
  DEFAULT_PROMPT_OPTIONS,
  parsePromptOptions,
  type DraftKind,
  type PromptOptions,
} from '@/lib/studio/options';
import type { ReferenceLink } from '@/lib/studio/reference-link';
import { isJobResumable } from '@/lib/generation/job-state';
import {
  getLatestDraftJob,
  getLatestDraftJobOptions,
  syncDraftJobs,
  type GenerationJobView,
} from '@/lib/generation/jobs';
import { clampModel } from '@/lib/generation/models';
import { persistBlankIds } from '@/lib/studio/draft-blank-store';

// 스튜디오 사이드바 상단에 표시하는 저장소 정보 (권한 확인용 조회 결과, comlog 요약 제외)
export interface StudioRepositoryInfo {
  id: string;
  ownerLogin: string;
  name: string;
  htmlUrl: string;
  branch: string;
  // 비공개 저장소 여부 (게시하면 코드가 공개된다는 경고에 사용)
  isPrivate: boolean;
  // GitHub 저장소의 기본 브랜치 (저장소 설정의 브랜치 목록에서 맨 앞에 둠)
  defaultBranch: string;
}

// 초안 목록 맨 위 comlog 항목과 회차 칸에 쓰는 프로젝트 요약
export interface StudioComlog {
  // 꺼져 있으면 "꺼짐" 으로 보이고 회차 열람만 됨 (새 회차 없음)
  enabled: boolean;
  // 관리자가 프로젝트를 숨김
  isHidden: boolean;
  status: ComlogProjectStatus;
  // 아직 회차에 쓰이지 않은 밀린 커밋 수 (회차 칸 맨 위 안내)
  openBacklogCount: number;
}

// 스튜디오 화면이 쓰는 저장소 정보 (comlog 를 한 번도 켜지 않았으면 comlog 는 null)
export interface StudioRepository extends StudioRepositoryInfo {
  comlog: StudioComlog | null;
}

// 초안 목록 항목
export interface StudioDraftSummary {
  id: string;
  title: string;
  status: DraftStatus;
  // 초안 종류 (일반 글 / comlog 회차)와 짝 초안(함께 만든 다른 종류)
  kind: DraftKind;
  pairedDraftId: string | null;
  // 게시한 초안의 공개 범위 (post 조인 결과, 게시 전에는 null)
  visibility: PostVisibility | null;
  // 답변 대기(awaiting_input)인 초안 작성 작업이 있는지 (목록 표시용)
  isAwaitingInput: boolean;
  // 만든 시각 (회차 칸의 날짜와 순서)
  createdAt: Date;
}

// 게시 창의 번역 요청 정보
export interface PublishTranslation {
  // 번역 기능을 쓸 수 있음 (실행기가 설정됐고 일반 글)
  enabled: boolean;
  // 원문 언어 기본값: 게시된 글은 지금 원문 언어, 아니면 초안을 AI 가 쓴 언어 (없으면 null → 화면 언어)
  sourceLocale: Locale | null;
  // 번역 체크 기본값 (커밋 트리거·저장소 설정이 켠 초안)
  requested: boolean;
  // 이미 AI 번역본이 있음 (다시 게시하면서 번역을 끄면 안내)
  hasTranslation: boolean;
}

// 편집기에서 여는 초안
export interface StudioDraft extends Omit<
  StudioDraftSummary,
  'isAwaitingInput'
> {
  content: JSONContent | null;
  // 게시글 (게시 전에는 null, 주소 생성과 공개 범위에 사용)
  post: { id: string; slug: string; visibility: PostVisibility } | null;
  // 마지막 초안 작성 요청의 기본 옵션 (빈칸 채우기 작업은 건너뜀, 요청 기록이 없으면 기본값)
  promptOptions: PromptOptions;
  // 추가한 순서대로
  referenceLinks: ReferenceLink[];
  // 이어서 보여 줄 AI 작업 (종류와 무관하게 가장 최근 작업이 진행 중이거나 최근에 실패했으면)
  resumableJob: GenerationJobView | null;
  // 마지막으로 본문 전체를 바꾼 초안 작성 작업 id (바뀌면 편집기가 새 본문을 다시 불러옴)
  // - 빈칸 채우기는 편집기가 그 빈칸만 직접 바꾸므로 넣지 않음 (다시 불러오면 저장 전 편집이 사라짐)
  contentRevision: string | null;
  // 기술 태그 (편집기 맨 아래에서 수정, AI 결과 반영 때 바뀔 수 있음)
  tags: string[];
  // 게시 창의 작성자 표시: 미리보기용 GitHub 정보와 처음 선택돼 있을 설정
  publishAuthor: PublishAuthor;
  // comlog 회차일 때 프로젝트의 공개 범위 (게시 창의 실효 공개 범위 안내용, 일반 글은 null)
  projectVisibility: ComlogVisibility | null;
  // comlog 회차일 때 프로젝트 주소 조각 (게시한 회차의 공개 주소용, 일반 글은 null)
  comlogProject: { id: string; slug: string } | null;
  // 게시 창의 번역 요청 (원문 언어 기본값, 번역 체크 기본값, 기존 번역본 유무)
  publishTranslation: PublishTranslation;
  // 최근 완료된 초안 작성 작업이 쓴 커밋 (회차를 열 때 커밋 목록에서 미리 고름, 없으면 빈 배열)
  appliedShas: string[];
}

export interface PublishAuthor {
  identity: AuthorIdentity;
  initial: AuthorDisplaySettings;
}

// 게시글 행의 작성자 표시 열을 설정 값으로
const toAuthorDisplay = (row: {
  authorDisplay: AuthorDisplaySettings['mode'];
  authorNickname: string | null;
  showAuthorProfile: boolean;
}): AuthorDisplaySettings => ({
  mode: row.authorDisplay,
  nickname: row.authorNickname,
  showProfile: row.showAuthorProfile,
});

/**
 * 게시 창에 쓸 작성자 정보
 * - 처음 선택값: 이 초안의 게시글 설정 → 없으면 가장 최근에 게시한 글의 설정 → 없으면 기본값
 */
export const getPublishAuthor = async (
  userId: string,
  current: AuthorDisplaySettings | null,
): Promise<PublishAuthor> => {
  const [[identity], latest] = await Promise.all([
    db
      .select({
        name: user.name,
        githubLogin: user.githubLogin,
        image: user.image,
      })
      .from(user)
      .where(eq(user.id, userId))
      .limit(1),
    current
      ? Promise.resolve([])
      : db
          .select({
            authorDisplay: post.authorDisplay,
            authorNickname: post.authorNickname,
            showAuthorProfile: post.showAuthorProfile,
          })
          .from(post)
          .where(eq(post.userId, userId))
          .orderBy(desc(post.updatedAt), desc(post.id))
          .limit(1),
  ]);

  return {
    identity: identity ?? { name: '', githubLogin: null, image: null },
    initial:
      current ??
      (latest[0] ? toAuthorDisplay(latest[0]) : DEFAULT_AUTHOR_DISPLAY),
  };
};

/**
 * 사용자가 연동한 저장소 (연동하지 않았으면 null)
 * - 스튜디오 레이아웃과 페이지가 같은 요청에서 함께 호출하므로 React cache 로 1회만 조회
 * - 여러 서버 액션이 권한 확인에 쓰므로 comlog 요약은 넣지 않음 (화면은 getStudioComlog 를 함께 씀)
 */
export const getStudioRepository = cache(
  async (
    userId: string,
    repositoryId: string,
  ): Promise<StudioRepositoryInfo | null> => {
    const [repository] = await db
      .select({
        id: githubRepository.id,
        ownerLogin: githubRepository.ownerLogin,
        name: githubRepository.name,
        htmlUrl: githubRepository.htmlUrl,
        isPrivate: githubRepository.isPrivate,
        defaultBranch: githubRepository.defaultBranch,
        branch: userRepository.branch,
      })
      .from(userRepository)
      .innerJoin(
        githubRepository,
        eq(userRepository.repositoryId, githubRepository.id),
      )
      .where(
        and(
          eq(userRepository.userId, userId),
          eq(userRepository.repositoryId, repositoryId),
        ),
      )
      .limit(1);

    return repository ?? null;
  },
);

/**
 * 스튜디오 화면의 comlog 요약 (comlog 를 한 번도 켜지 않았으면 null)
 * - 밀린 커밋 수: backlog 로 제외한 커밋 중 회차 작업(실패 제외)에 아직 쓰이지 않은 것
 */
export const getStudioComlog = async (
  userId: string,
  repositoryId: string,
): Promise<StudioComlog | null> => {
  const project = await getComlogProject(userId, repositoryId);

  if (!project) {
    return null;
  }

  const excluded = await listExcludedShas(userId, repositoryId);
  const backlog = Array.from(excluded)
    .filter(([, reason]) => reason === 'backlog')
    .map(([sha]) => sha);
  const used = await findConsumedShas(userId, repositoryId, backlog, 'comlog');

  return {
    enabled: project.enabled,
    isHidden: project.bannedAt !== null,
    status: project.status,
    openBacklogCount: countOpenBacklog(backlog, used),
  };
};

// 저장소의 초안 전체 (최근 수정순, 개수 제한 없음)
export const listStudioDrafts = async (
  userId: string,
  repositoryId: string,
): Promise<StudioDraftSummary[]> => {
  return db
    .select({
      id: draft.id,
      title: draft.title,
      status: draft.status,
      kind: draft.kind,
      pairedDraftId: draft.pairedDraftId,
      visibility: post.visibility,
      createdAt: draft.createdAt,
      isAwaitingInput: sql<boolean>`exists (
        select 1 from ${draftPrompt}
        where ${draftPrompt.draftId} = ${draft.id}
          and ${draftPrompt.kind} = 'draft'
          and ${draftPrompt.status} = 'awaiting_input'
      )`,
    })
    .from(draft)
    .leftJoin(post, eq(post.draftId, draft.id))
    .where(and(eq(draft.userId, userId), eq(draft.repositoryId, repositoryId)))
    .orderBy(desc(draft.updatedAt), desc(draft.id));
};

// 본인이 해당 저장소에 만든 초안인지 (초안을 바꾸는 액션의 권한 확인용)
export const isOwnedDraft = async (
  userId: string,
  repositoryId: string,
  draftId: string,
) => {
  const [row] = await db
    .select({ id: draft.id })
    .from(draft)
    .where(
      and(
        eq(draft.id, draftId),
        eq(draft.userId, userId),
        eq(draft.repositoryId, repositoryId),
      ),
    )
    .limit(1);

  return Boolean(row);
};

// 초안의 종류 (소유한 초안이 아니면 null)
export const getDraftKind = async (
  userId: string,
  repositoryId: string,
  draftId: string,
): Promise<DraftKind | null> => {
  const [row] = await db
    .select({ kind: draft.kind })
    .from(draft)
    .where(
      and(
        eq(draft.id, draftId),
        eq(draft.userId, userId),
        eq(draft.repositoryId, repositoryId),
      ),
    )
    .limit(1);

  return row?.kind ?? null;
};

// 초안의 참고 링크 (추가한 순서대로)
export const listDraftReferenceLinks = async (
  draftId: string,
): Promise<ReferenceLink[]> => {
  return db
    .select({ id: draftReferenceLink.id, url: draftReferenceLink.url })
    .from(draftReferenceLink)
    .where(eq(draftReferenceLink.draftId, draftId))
    .orderBy(asc(draftReferenceLink.createdAt), asc(draftReferenceLink.id));
};

// 저장된 모델을 지금 등급에서 쓸 수 있는 가장 높은 모델로 낮춤
const clampPromptModel = (
  options: PromptOptions,
  role: string | null | undefined,
): PromptOptions => ({ ...options, model: clampModel(role, options.model) });

// 본인이 해당 저장소에 만든 초안 (아니면 null, role 은 사용자 등급)
export const getStudioDraft = async (
  userId: string,
  role: string | null | undefined,
  repositoryId: string,
  draftId: string,
): Promise<StudioDraft | null> => {
  if (!(await isOwnedDraft(userId, repositoryId, draftId))) {
    return null;
  }

  // 화면을 열 때 시간 초과된 작업 정리 + 완료한 결과 반영 (본문을 읽기 전에, 빈칸 채우기 결과도)
  await syncDraftJobs(draftId, { applyFills: true });

  const [row] = await db
    .select({
      id: draft.id,
      title: draft.title,
      status: draft.status,
      kind: draft.kind,
      translateOnPublish: draft.translateOnPublish,
      pairedDraftId: draft.pairedDraftId,
      visibility: post.visibility,
      createdAt: draft.createdAt,
      postId: post.id,
      // 게시글 링크는 원문 주소
      postSlug: postTranslation.slug,
      postLocale: postTranslation.locale,
      authorDisplay: post.authorDisplay,
      authorNickname: post.authorNickname,
      showAuthorProfile: post.showAuthorProfile,
      content: draft.content,
      tags: draft.tags,
    })
    .from(draft)
    .leftJoin(post, eq(post.draftId, draft.id))
    .leftJoin(postTranslation, originalTranslationOf())
    .where(
      and(
        eq(draft.id, draftId),
        eq(draft.userId, userId),
        eq(draft.repositoryId, repositoryId),
      ),
    )
    .limit(1);

  if (!row) {
    return null;
  }

  const {
    postId,
    postSlug,
    postLocale,
    authorDisplay,
    authorNickname,
    showAuthorProfile,
    ...draftRow
  } = row;
  // 게시 전 초안은 left join 이라 표시 열이 모두 null
  const currentAuthor =
    authorDisplay !== null && showAuthorProfile !== null
      ? toAuthorDisplay({ authorDisplay, authorNickname, showAuthorProfile })
      : null;

  const [
    content,
    lastPrompt,
    referenceLinks,
    latestJob,
    latestDraftJob,
    publishAuthor,
    project,
    appliedShas,
    draftLocale,
    hasTranslation,
  ] = await Promise.all([
    // id 가 없는 빈칸(기능 추가 전 본문)에 id 를 붙여 저장 (빈칸 채우기는 저장된 id 로 찾음)
    isDraftDocument(row.content) ? persistBlankIds(row.id, row.content) : null,
    getLatestDraftJobOptions(row.id),
    listDraftReferenceLinks(row.id),
    getLatestDraftJob(row.id),
    getLatestDraftJob(row.id, 'draft'),
    getPublishAuthor(userId, currentAuthor),
    row.kind === 'comlog'
      ? getComlogProject(userId, repositoryId)
      : Promise.resolve(null),
    getAppliedShas(userId, row.id),
    postLocale ? Promise.resolve(null) : getLatestDraftLocale(row.id),
    postId ? hasMachineTranslation(postId) : Promise.resolve(false),
  ]);

  return {
    ...draftRow,
    post:
      postId !== null && postSlug !== null && row.visibility !== null
        ? { id: postId, slug: postSlug, visibility: row.visibility }
        : null,
    content,
    promptOptions: clampPromptModel(
      parsePromptOptions(lastPrompt) ?? DEFAULT_PROMPT_OPTIONS,
      role,
    ),
    referenceLinks,
    resumableJob:
      latestJob && isJobResumable(latestJob, new Date()) ? latestJob : null,
    contentRevision:
      latestDraftJob?.status === 'completed' && latestDraftJob.applied
        ? latestDraftJob.id
        : null,
    publishAuthor,
    projectVisibility: project?.visibility ?? null,
    comlogProject: project && { id: project.id, slug: project.slug },
    appliedShas,
    publishTranslation: {
      enabled: row.kind === 'post' && isTranslationEnabled(),
      sourceLocale: postLocale ?? draftLocale,
      requested: row.translateOnPublish,
      hasTranslation,
    },
  };
};

// 초안을 AI 가 마지막으로 쓴 언어 (초안 작성 작업 기준, 없거나 알 수 없으면 null)
const getLatestDraftLocale = async (
  draftId: string,
): Promise<Locale | null> => {
  const [job] = await db
    .select({ locale: draftPrompt.locale })
    .from(draftPrompt)
    .where(and(eq(draftPrompt.draftId, draftId), eq(draftPrompt.kind, 'draft')))
    .orderBy(desc(draftPrompt.createdAt))
    .limit(1);

  return isLocale(job?.locale) ? job.locale : null;
};

// 게시글에 AI 번역본이 있는지
const hasMachineTranslation = async (postId: string): Promise<boolean> => {
  const [row] = await db
    .select({ postId: postTranslation.postId })
    .from(postTranslation)
    .where(
      and(
        eq(postTranslation.postId, postId),
        eq(postTranslation.origin, 'machine'),
      ),
    )
    .limit(1);

  return row !== undefined;
};
