import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { Trans } from '@lingui/react/macro';
import ProjectCard from '@/components/comlog/project-card';
import PageLayout from '@/components/layout/page-layout';
import MainFooter from '@/components/main/main-footer';
import MainHeader from '@/components/main/main-header';
import PostPagination from '@/components/posts/post-pagination';
import { getSession } from '@/lib/auth/session';
import { COMLOG_PATH } from '@/lib/comlog/paths';
import { listComlogProjects } from '@/lib/comlog/queries';
import { getLocale, initLingui } from '@/lib/i18n/server';
import { getSiteOrigin } from '@/lib/posts/metadata';
import { parsePageParam } from '@/lib/posts/post-list';
import {
  COMLOG_DESCRIPTION,
  COMLOG_TAGLINE,
  COMLOG_TITLE,
} from '@/lib/seo/copy';
import { buildWebsiteOpenGraph } from '@/lib/seo/open-graph';
import { buildLocalizedAlternates } from '@/lib/seo/urls';

interface ComlogPageProps {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}

// 목록 쪽 주소 (1쪽은 page 쿼리 없이)
const getComlogListHref = (page: number) =>
  page > 1 ? `${COMLOG_PATH}?page=${page}` : COMLOG_PATH;

/** comlog 목록 메타데이터: 언어별 대표 주소와 hreflang (2쪽부터는 `?page=N` 이 대표 주소) */
export async function generateMetadata({
  searchParams,
}: ComlogPageProps): Promise<Metadata> {
  const i18n = await initLingui();
  const locale = await getLocale();
  const page = parsePageParam((await searchParams).page);
  const origin = getSiteOrigin();
  const title = i18n._(COMLOG_TITLE);
  const description = i18n._(COMLOG_DESCRIPTION);
  const alternates = origin
    ? buildLocalizedAlternates(
        origin,
        COMLOG_PATH,
        locale,
        page > 1 ? `?page=${page}` : '',
      )
    : undefined;

  return {
    title,
    description,
    alternates,
    openGraph: buildWebsiteOpenGraph({
      locale,
      title,
      description,
      url: alternates?.canonical,
    }),
    twitter: { card: 'summary_large_image', title, description },
  };
}

/**
 * comlog 프로젝트 카드 목록
 * - 켜져 있고 공개인 프로젝트 중 실효 공개 회차가 하나 이상인 것만, 최근 회차 게시순
 * - 카드마다 최근 회차 게시 시각을 보여 줌 (매일 검수 루틴이 지난 하루 회차가 있는 프로젝트를 찾는 기준)
 * - page 가 양의 정수가 아니면 1쪽, 마지막 쪽보다 크면 404
 */
export default async function ComlogPage({ searchParams }: ComlogPageProps) {
  const i18n = await initLingui();
  const locale = await getLocale();
  const page = parsePageParam((await searchParams).page);
  const [session, { projects, totalPages }] = await Promise.all([
    getSession(),
    listComlogProjects(page),
  ]);

  // 1쪽은 비어 있어도 안내를 보여 주고, 그 뒤 쪽은 마지막 쪽을 넘으면(프로젝트가 없어도) 404
  if (page > 1 && page > totalPages) {
    notFound();
  }

  return (
    <PageLayout
      header={<MainHeader isSignedIn={Boolean(session)} />}
      footer={<MainFooter />}
      className="flex flex-col"
    >
      <section className="mx-auto flex w-full max-w-6xl flex-1 flex-col gap-8 px-5 pt-8 pb-12 pc:gap-10 pc:px-0 pc:pt-14 pc:pb-20">
        <header className="flex flex-col gap-2">
          <h1 className="text-[26px] leading-[1.3] font-bold tracking-[-0.8px] text-ink pc:text-[34px]">
            comlog
          </h1>
          <p className="text-[15px] leading-[1.6] text-ink-muted pc:text-[16px]">
            {i18n._(COMLOG_TAGLINE)}
          </p>
        </header>
        {projects.length > 0 ? (
          <div className="flex flex-col gap-8 pc:gap-12">
            <ul className="grid grid-cols-1 gap-5 sm:grid-cols-2 pc:grid-cols-3 pc:gap-6">
              {projects.map((project) => (
                <li key={project.id}>
                  <ProjectCard project={project} locale={locale} />
                </li>
              ))}
            </ul>
            <PostPagination
              currentPage={page}
              totalPages={totalPages}
              getHref={getComlogListHref}
            />
          </div>
        ) : (
          <p className="my-auto text-center text-[14px] leading-[1.7] text-ink-muted">
            <Trans>아직 공개된 프로젝트가 없습니다</Trans>
          </p>
        )}
      </section>
    </PageLayout>
  );
}
