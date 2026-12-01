import { sql } from 'drizzle-orm';
import {
  boolean,
  check,
  foreignKey,
  text,
  timestamp,
  unique,
} from 'drizzle-orm/pg-core';
import { comdraftSchema } from '@/lib/db/pg-schema';
import { user } from '@/lib/db/schema/auth';
import { userRepository } from '@/lib/db/schema/github';
import { image } from '@/lib/db/schema/image';
import type { ComlogVisibility } from '@/lib/comlog/rules';
import type { AuthorDisplayMode } from '@/lib/posts/author-display';

/**
 * comlog 프로젝트 테이블
 *
 * - comlog_project: 사용자 + 저장소별 프로젝트 한 행 (프로젝트 페이지와 회차 묶음의 기준)
 *   → 저장소 연동을 해제하면 함께 삭제됨, 끄면 enabled 만 내리고 행과 회차는 남김
 *   → 프로젝트 소개·기술 스택·공개 범위·작성자 표시는 소개 편집 화면에서 바꿈
 */

// 프로젝트 진행 상태 (in_progress: 진행 중, completed: 완료)
export const COMLOG_PROJECT_STATUSES = ['in_progress', 'completed'] as const;
export type ComlogProjectStatus = (typeof COMLOG_PROJECT_STATUSES)[number];

export const comlogProject = comdraftSchema.table(
  'comlog_project',
  {
    id: text('id').primaryKey(),
    userId: text('user_id')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    repositoryId: text('repository_id').notNull(),
    // comlog 사용 여부 (끄면 공개 화면에서 숨김)
    enabled: boolean('enabled').default(true).notNull(),
    // 프로젝트 이름 (처음엔 저장소 이름)
    name: text('name').notNull(),
    // 주소용 slug (이름에서 만듦)
    slug: text('slug').notNull(),
    // 소개 본문 (처음엔 저장소 설명, 비어 있을 수 있음)
    intro: text('intro').default('').notNull(),
    status: text('status')
      .$type<ComlogProjectStatus>()
      .default('in_progress')
      .notNull(),
    // 기술 스택 (게시글 태그 정규화 규칙, 최대 20개)
    techStack: text('tech_stack').array().default([]).notNull(),
    // 사용자가 지운 기술 (자동 추가에서 제외)
    removedTech: text('removed_tech').array().default([]).notNull(),
    // 대표 이미지 (null 이면 이름으로 만든 자동 이미지, 이미지가 지워지면 null)
    coverImageId: text('cover_image_id').references(() => image.id, {
      onDelete: 'set null',
    }),
    // GitHub 링크 표시 (공개 저장소만 켤 수 있음)
    showGithubLink: boolean('show_github_link').default(true).notNull(),
    // 데모 링크 (http/https 만)
    demoUrl: text('demo_url'),
    visibility: text('visibility')
      .$type<ComlogVisibility>()
      .default('public')
      .notNull(),
    // 프로젝트 페이지·카드의 작성자 표시 (게시글과 같은 타입·기본값)
    authorDisplay: text('author_display')
      .$type<AuthorDisplayMode>()
      .default('name')
      .notNull(),
    authorNickname: text('author_nickname'),
    showAuthorProfile: boolean('show_author_profile').default(true).notNull(),
    // 첫 회차를 게시할 때 작성자 표시를 채운 시각 (null 이면 아직 채우지 않음)
    authorSetAt: timestamp('author_set_at', {
      withTimezone: true,
      precision: 3,
    }),
    // 관리자가 프로젝트를 통째로 숨긴 시각과 사유 (null 이면 정상)
    bannedAt: timestamp('banned_at', { withTimezone: true, precision: 3 }),
    banReason: text('ban_reason'),
    createdAt: timestamp('created_at', { withTimezone: true, precision: 3 })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true, precision: 3 })
      .defaultNow()
      .$onUpdate(() => new Date())
      .notNull(),
  },
  (table) => [
    unique('comlog_project_user_repository_unique').on(
      table.userId,
      table.repositoryId,
    ),
    foreignKey({
      name: 'comlog_project_user_repository_fk',
      columns: [table.userId, table.repositoryId],
      foreignColumns: [userRepository.userId, userRepository.repositoryId],
    }).onDelete('cascade'),
    check(
      'comlog_project_status_check',
      sql`${table.status} in ('in_progress', 'completed')`,
    ),
    check(
      'comlog_project_visibility_check',
      sql`${table.visibility} in ('public', 'unlisted', 'private')`,
    ),
    check(
      'comlog_project_author_display_check',
      sql`${table.authorDisplay} in ('name', 'login', 'nickname')`,
    ),
    check(
      'comlog_project_author_nickname_check',
      sql`(${table.authorDisplay} = 'nickname') = (${table.authorNickname} is not null)`,
    ),
  ],
);

export type ComlogProjectRow = typeof comlogProject.$inferSelect;
