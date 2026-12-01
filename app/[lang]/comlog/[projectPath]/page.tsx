import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { msg } from '@lingui/core/macro';
import { Trans } from '@lingui/react/macro';
import EntryList from '@/components/comlog/entry-list';
import ProjectIntro from '@/components/comlog/project-intro';
import PageLayout from '@/components/layout/page-layout';
import MainFooter from '@/components/main/main-footer';
import MainHeader from '@/components/main/main-header';
import { getSession } from '@/lib/auth/session';
import { buildComlogProjectMetadata } from '@/lib/comlog/metadata';
import {
  getEncodedComlogProjectPath,
  parseComlogProjectParam,
} from '@/lib/comlog/paths';
import { getComlogProjectPage } from '@/lib/comlog/queries';
import { localizePath } from '@/lib/i18n/config';
import { localizedPermanentRedirect } from '@/lib/i18n/request';
import { getLocale, initLingui } from '@/lib/i18n/server';
import { getSiteOrigin } from '@/lib/posts/metadata';
import { buildComlogProjectJsonLd, serializeJsonLd } from '@/lib/seo/json-ld';

interface ProjectPageProps {
  params: Promise<{ projectPath: string }>;
}

// 소개가 비어 있는 프로젝트의 검색 설명
const FALLBACK_DESCRIPTION = msg`comlog 프로젝트의 작업 기록을 최근 순으로 모았습니다.`;

// 비공개 프로젝트는 작성자만 보므로 보는 사람을 함께 넘김 (React cache 로 페이지와 한 번만 조회)
const loadPage = async (projectPath: string) => {
  const parsed = parseComlogProjectParam(projectPath);

  if (!parsed) return null;

  const session = await getSession();
  const page = await getComlogProjectPage(parsed.id, session?.user.id ?? null);

  return page && { parsed, page, session };
};

export async function generateMetadata({
  params,
}: ProjectPageProps): Promise<Metadata> {
  const loaded = await loadPage((await params).projectPath);
  const origin = getSiteOrigin();

  if (!loaded || !origin) return {};

  const i18n = await initLingui();

  return buildComlogProjectMetadata(
    loaded.page,
    origin,
    await getLocale(),
    i18n._(FALLBACK_DESCRIPTION),
  );
}

/**
 * comlog 프로젝트 페이지: 상단 소개 + 회차 목록 (최신순, 게시 시각 포함)
 * - 꺼짐·밴된 프로젝트, 남의 비공개 프로젝트는 404 (일부 공개는 주소로 열리고 noindex)
 * - 이름이 바뀌어 slug 가 달라진 예전 주소는 현재 주소로 영구 이동
 */
export default async function ProjectPage({ params }: ProjectPageProps) {
  await initLingui();
  const locale = await getLocale();
  const loaded = await loadPage((await params).projectPath);

  if (!loaded) notFound();

  const { parsed, page, session } = loaded;
  const { project, entries, isOwner } = page;

  if (parsed.slug !== project.slug) {
    await localizedPermanentRedirect(getEncodedComlogProjectPath(project));
  }

  // 검색 결과의 프로젝트 정보 (schema.org CollectionPage, 검색 노출 대상일 때만)
  const origin = getSiteOrigin();
  const canonicalUrl =
    origin &&
    `${origin}${localizePath(locale, getEncodedComlogProjectPath(project))}`;
  const jsonLd =
    canonicalUrl &&
    page.isIndexable &&
    buildComlogProjectJsonLd({
      url: canonicalUrl,
      name: project.name,
      description: project.intro,
      image: project.coverUrl ?? `${canonicalUrl}/opengraph-image`,
      updatedAt: project.updatedAt,
      authorName: project.author.name,
      authorUrl: project.author.profileUrl,
      techStack: project.techStack,
    });

  return (
    <PageLayout
      header={<MainHeader isSignedIn={Boolean(session)} />}
      footer={<MainFooter />}
    >
      <div className="mx-auto flex w-full max-w-3xl flex-col gap-10 px-5 pt-8 pb-12 pc:gap-14 pc:px-0 pc:pt-14 pc:pb-20">
        <ProjectIntro project={project} isOwner={isOwner} />
        <section className="flex flex-col gap-2">
          <h2 className="border-b border-line pb-3 text-[17px] font-bold text-ink pc:text-[19px]">
            <Trans>회차</Trans>
          </h2>
          <EntryList project={project} entries={entries} locale={locale} />
        </section>
        {jsonLd && (
          <script
            type="application/ld+json"
            dangerouslySetInnerHTML={{ __html: serializeJsonLd(jsonLd) }}
          />
        )}
      </div>
    </PageLayout>
  );
}
