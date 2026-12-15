import 'server-only';
import { and, desc, eq, gt, inArray, lt, sql } from 'drizzle-orm';
import type { JSONContent } from '@tiptap/core';
import { db } from '@/lib/db';
import {
  post,
  postTranslation,
  postTranslationJob,
  user,
} from '@/lib/db/schema';
import type { Locale } from '@/lib/i18n/config';
import {
  TRANSLATION_STALE_MS,
  type TranslationErrorCode,
  type TranslationSource,
} from '@/lib/translation/contract';
import { isOverDailyLimit } from '@/lib/translation/rules';
import { buildTranslatedValues } from '@/lib/translation/values';

/**
 * 번역 작업 DB 함수 (앱 계정)
 * - 번역 함수(Lambda)는 같은 규칙을 번역 전용 계정으로 따로 구현함 (comdraft-lambda src/translation/jobs.ts)
 */

const DAY_MS = 24 * 60 * 60 * 1000;

// 요청 판단에 필요한 값: 글과 원문 행, 사용자 밴, 최근 24시간 작업 수
export const loadTranslationContext = async (
  userId: string,
  postId: string,
) => {
  const [row] = await db
    .select({
      id: post.id,
      userId: post.userId,
      kind: post.kind,
      bannedAt: post.bannedAt,
      updatedAt: post.updatedAt,
      sourceLocale: postTranslation.locale,
      content: postTranslation.content,
    })
    .from(post)
    .leftJoin(
      postTranslation,
      and(
        eq(postTranslation.postId, post.id),
        eq(postTranslation.origin, 'original'),
      ),
    )
    .where(eq(post.id, postId))
    .limit(1);

  const [requester] = await db
    .select({ bannedAt: user.bannedAt })
    .from(user)
    .where(eq(user.id, userId))
    .limit(1);

  const [recent] = await db
    .select({ count: sql<number>`count(*)::int` })
    .from(postTranslationJob)
    .where(
      and(
        eq(postTranslationJob.userId, userId),
        gt(postTranslationJob.createdAt, new Date(Date.now() - DAY_MS)),
      ),
    );

  return {
    post: row ?? null,
    // 원문 언어와 번역에 보낼 원문 스냅숏 (원문 행이 없으면 null)
    source:
      row?.content && row.sourceLocale
        ? {
            locale: row.sourceLocale,
            value: { content: row.content as JSONContent },
          }
        : null,
    userBanned: !requester || requester.bannedAt !== null,
    recentJobCount: recent?.count ?? 0,
  };
};

/**
 * 대상 언어마다 작업 행을 만듦 (한 트랜잭션)
 * - 15분 넘게 진행 중인 이 글의 작업은 timed_out 으로 정리
 * - 같은 글·언어로 진행 중인 작업은 superseded 로 바꿈 (그 작업의 번역 함수는 저장 단계에서 멈춤)
 */
export type CreateTranslationJobsResult =
  | { status: 'created'; jobIds: string[] }
  | { status: 'daily_limit' };

export const createTranslationJobs = async (input: {
  userId: string;
  postId: string;
  sourceLocale: Locale;
  sourceUpdatedAt: Date;
  source: TranslationSource;
  targets: Locale[];
}): Promise<CreateTranslationJobsResult> => {
  return db.transaction(async (tx) => {
    const active = inArray(postTranslationJob.status, ['queued', 'running']);

    // 같은 사용자의 요청은 줄 세워 하루 상한을 이 안에서 다시 셈 (동시 요청이 밖의 검사를 함께 통과해도 넘지 않게,
    // 같은 글·언어의 동시 요청도 대체 → 넣기가 차례로 일어나 진행 중 유일 인덱스에 걸리지 않음)
    await tx.execute(
      sql`select pg_advisory_xact_lock(hashtext(${`translation:${input.userId}`}))`,
    );

    const [recent] = await tx
      .select({ count: sql<number>`count(*)::int` })
      .from(postTranslationJob)
      .where(
        and(
          eq(postTranslationJob.userId, input.userId),
          gt(postTranslationJob.createdAt, new Date(Date.now() - DAY_MS)),
        ),
      );

    if (isOverDailyLimit(recent?.count ?? 0, input.targets.length)) {
      return { status: 'daily_limit' };
    }

    await tx
      .update(postTranslationJob)
      .set({ status: 'failed', errorCode: 'timed_out', finishedAt: new Date() })
      .where(
        and(
          eq(postTranslationJob.postId, input.postId),
          active,
          lt(
            postTranslationJob.createdAt,
            new Date(Date.now() - TRANSLATION_STALE_MS),
          ),
        ),
      );

    await tx
      .update(postTranslationJob)
      .set({
        status: 'failed',
        errorCode: 'superseded',
        finishedAt: new Date(),
      })
      .where(
        and(
          eq(postTranslationJob.postId, input.postId),
          inArray(postTranslationJob.targetLocale, input.targets),
          active,
        ),
      );

    const rows = await tx
      .insert(postTranslationJob)
      .values(
        input.targets.map((targetLocale) => ({
          id: crypto.randomUUID(),
          postId: input.postId,
          userId: input.userId,
          sourceLocale: input.sourceLocale,
          targetLocale,
          sourceUpdatedAt: input.sourceUpdatedAt,
          source: input.source,
        })),
      )
      .returning({ id: postTranslationJob.id });

    return { status: 'created', jobIds: rows.map((row) => row.id) };
  });
};

// 진행 전·중인 작업을 실패로 (이미 끝난 작업은 그대로)
export const failTranslationJob = (
  jobId: string,
  errorCode: TranslationErrorCode,
) =>
  db
    .update(postTranslationJob)
    .set({ status: 'failed', errorCode, finishedAt: new Date() })
    .where(
      and(
        eq(postTranslationJob.id, jobId),
        inArray(postTranslationJob.status, ['queued', 'running']),
      ),
    );

// queued → running (다른 상태면 null: 이미 대체·실패한 작업)
export const claimTranslationJob = async (jobId: string) => {
  const [job] = await db
    .update(postTranslationJob)
    .set({ status: 'running', startedAt: new Date() })
    .where(
      and(
        eq(postTranslationJob.id, jobId),
        eq(postTranslationJob.status, 'queued'),
      ),
    )
    .returning({
      targetLocale: postTranslationJob.targetLocale,
      source: postTranslationJob.source,
    });

  return job ?? null;
};

export type SaveTranslationOutcome =
  | 'completed'
  | 'stale'
  | 'source_changed'
  | 'invalid_output';

/**
 * 번역 결과를 AI 번역 행으로 저장하고 작업을 완료 (한 트랜잭션, 번역 함수의 저장 규칙과 같음)
 * - 작업이 아직 running 이 아니면 stale (대체·시간 초과된 작업의 결과는 버림)
 * - 원문이 그 사이 다시 게시됐으면 source_changed 로 실패
 * - 같은 언어의 AI 번역 행을 고치고, 없으면 새로 넣음 (원문 행은 건드리지 않음)
 */
export const saveMachineTranslation = async (
  jobId: string,
  content: JSONContent,
  usage: { tokens: number; cost: number },
): Promise<SaveTranslationOutcome> => {
  return db.transaction(async (tx) => {
    const [job] = await tx
      .select({
        postId: postTranslationJob.postId,
        targetLocale: postTranslationJob.targetLocale,
        sourceUpdatedAt: postTranslationJob.sourceUpdatedAt,
      })
      .from(postTranslationJob)
      .where(
        and(
          eq(postTranslationJob.id, jobId),
          eq(postTranslationJob.status, 'running'),
        ),
      )
      .for('update');

    if (!job) {
      return 'stale';
    }

    const finish = (
      status: 'completed' | 'failed',
      errorCode: TranslationErrorCode | null,
    ) =>
      tx
        .update(postTranslationJob)
        .set({
          status,
          errorCode,
          finishedAt: new Date(),
          usedTokens: usage.tokens,
          usedCost: usage.cost,
        })
        .where(eq(postTranslationJob.id, jobId));

    const [current] = await tx
      .select({ updatedAt: post.updatedAt })
      .from(post)
      .where(eq(post.id, job.postId));

    if (current?.updatedAt.getTime() !== job.sourceUpdatedAt.getTime()) {
      await finish('failed', 'source_changed');
      return 'source_changed';
    }

    const values = buildTranslatedValues(content);

    if (!values) {
      await finish('failed', 'invalid_output');
      return 'invalid_output';
    }

    const row = {
      ...values,
      content,
      sourceUpdatedAt: job.sourceUpdatedAt,
      updatedAt: sql`now()`,
    };
    const updated = await tx
      .update(postTranslation)
      .set(row)
      .where(
        and(
          eq(postTranslation.postId, job.postId),
          eq(postTranslation.locale, job.targetLocale),
          eq(postTranslation.origin, 'machine'),
        ),
      )
      .returning({ postId: postTranslation.postId });

    if (updated.length === 0) {
      await tx.insert(postTranslation).values({
        ...row,
        postId: job.postId,
        locale: job.targetLocale,
        origin: 'machine',
      });
    }

    await finish('completed', null);
    return 'completed';
  });
};

// 상태 표시용: 주인의 글, 최근 작업들, AI 번역 행들 (남의 글이면 null)
export const readTranslationStatusRows = async (
  userId: string,
  postId: string,
) => {
  const [target] = await db
    .select({
      kind: post.kind,
      updatedAt: post.updatedAt,
      locale: postTranslation.locale,
    })
    .from(post)
    .innerJoin(
      postTranslation,
      and(
        eq(postTranslation.postId, post.id),
        eq(postTranslation.origin, 'original'),
      ),
    )
    .where(and(eq(post.id, postId), eq(post.userId, userId)))
    .limit(1);

  if (!target) {
    return null;
  }

  const [jobs, rows] = await Promise.all([
    db
      .select({
        targetLocale: postTranslationJob.targetLocale,
        status: postTranslationJob.status,
        errorCode: postTranslationJob.errorCode,
        createdAt: postTranslationJob.createdAt,
      })
      .from(postTranslationJob)
      .where(eq(postTranslationJob.postId, postId))
      .orderBy(desc(postTranslationJob.createdAt))
      .limit(20),
    db
      .select({
        locale: postTranslation.locale,
        sourceUpdatedAt: postTranslation.sourceUpdatedAt,
      })
      .from(postTranslation)
      .where(
        and(
          eq(postTranslation.postId, postId),
          eq(postTranslation.origin, 'machine'),
        ),
      ),
  ]);

  return { post: target, jobs, rows };
};
