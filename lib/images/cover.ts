import 'server-only';
import { and, eq } from 'drizzle-orm';
import { db } from '@/lib/db';
import { comlogProject, image } from '@/lib/db/schema';

type NewCoverImage = Omit<typeof image.$inferInsert, 'draftId'>;

/**
 * comlog 프로젝트 대표 이미지 기록을 넣고 프로젝트에 연결 (한 트랜잭션)
 * - draft_id 는 비움: 초안에 속하지 않으므로 장 수 상한(초안당)은 적용하지 않고 시간당 업로드 횟수 제한이 막음
 * - 이전 대표 이미지는 지우지 않음: 연결이 풀려 '주인 없는 이미지'가 되고 평소 정리(유예 10분)가 지움
 * @returns 연결했으면 true, 그 사용자의 프로젝트가 없으면 false (기록도 넣지 않음)
 */
export const insertCoverImage = async (
  repositoryId: string,
  values: NewCoverImage,
): Promise<boolean> =>
  db.transaction(async (tx) => {
    const [project] = await tx
      .select({ id: comlogProject.id })
      .from(comlogProject)
      .where(
        and(
          eq(comlogProject.userId, values.userId),
          eq(comlogProject.repositoryId, repositoryId),
        ),
      )
      .for('update');

    if (!project) {
      return false;
    }

    await tx.insert(image).values({ ...values, draftId: null });
    await tx
      .update(comlogProject)
      .set({ coverImageId: values.id })
      .where(eq(comlogProject.id, project.id));

    return true;
  });
