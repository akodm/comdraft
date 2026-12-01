import type { Metadata } from 'next';
import Image from 'next/image';
import { notFound } from 'next/navigation';
import { Trans } from '@lingui/react/macro';
import EntryNav from '@/components/comlog/entry-nav';
import { PrivateBadge } from '@/components/comlog/project-badges';
import PageLayout from '@/components/layout/page-layout';
import MainFooter from '@/components/main/main-footer';
import MainHeader from '@/components/main/main-header';
import PostContent from '@/components/posts/post-content';
import PostToc from '@/components/posts/post-toc';
import PostViewRecorder from '@/components/posts/post-view-recorder';
import LocalizedLink from '@/components/shared/localized-link';
import { getSession } from '@/lib/auth/session';
import { buildComlogEntryMetadata } from '@/lib/comlog/metadata';
import {
  getComlogProjectPath,
  getEncodedComlogEntryPath,
  getEncodedComlogProjectPath,
  parseComlogEntryParam,
  parseComlogProjectParam,
} from '@/lib/comlog/paths';
import { getComlogEntryPage } from '@/lib/comlog/queries';
import { formatDate } from '@/lib/dashboard/format';
import { localizePath } from '@/lib/i18n/config';
import { localizedPermanentRedirect } from '@/lib/i18n/request';
import { getLocale, initLingui } from '@/lib/i18n/server';
import { getSiteOrigin } from '@/lib/posts/metadata';
import { removeLeadingTitle } from '@/lib/posts/post-content';
import { buildPostOutline, getTocHeadings } from '@/lib/posts/post-outline';
import { getPostPath } from '@/lib/posts/post-path';
import { buildBlogPostingJsonLd, serializeJsonLd } from '@/lib/seo/json-ld';

interface EntryPageProps {
  params: Promise<{ projectPath: string; entryPath: string }>;
}

// 비공개 회차는 작성자만 보므로 보는 사람을 함께 넘김 (React cache 로 페이지와 한 번만 조회)
const loadPage = async ({
  projectPath,
  entryPath,
}: {
  projectPath: string;
  entryPath: string;
}) => {
  const project = parseComlogProjectParam(projectPath);
  const entry = parseComlogEntryParam(entryPath);

  if (!project || !entry) return null;

  const session = await getSession();
  const page = await getComlogEntryPage(
    project.id,
    entry.id,
    session?.user.id ?? null,
  );

  return page && { parsed: { project, entry }, page, session };
};

export async function generateMetadata({
  params,
}: EntryPageProps): Promise<Metadata> {
  const loaded = await loadPage(await params);
  const origin = getSiteOrigin();

  if (!loaded || !origin) return {};

  return buildComlogEntryMetadata(loaded.page, origin);
}

/**
 * comlog 회차 상세: 게시글 상세와 같은 본문 렌더링 + 이전/다음 회차 + 프로젝트로 돌아가기
 * - 볼 수 없는 회차(남의 비공개, 밴, 꺼짐·밴된 프로젝트, 다른 프로젝트의 회차)는 404
 * - 함께 만든 블로그 글이 볼 수 있게 게시되어 있으면 "자세한 과정은 이 글에서" 링크
 * - 프로젝트 이름이나 회차 제목이 바뀌어 slug 가 달라진 예전 주소는 현재 주소로 영구 이동
 */
export default async function EntryPage({ params }: EntryPageProps) {
  await initLingui();
  const locale = await getLocale();
  const loaded = await loadPage(await params);

  if (!loaded) notFound();

  const { parsed, page, session } = loaded;
  const { project, entry, previous, next, pairedPost } = page;

  if (
    parsed.project.slug !== project.slug ||
    parsed.entry.slug !== entry.slug
  ) {
    await localizedPermanentRedirect(getEncodedComlogEntryPath(project, entry));
  }

  const isRepublished = entry.updatedAt.getTime() > entry.publishedAt.getTime();
  const authorProfileUrl = entry.author.profileUrl;
  // 검색 결과의 글 정보 (schema.org BlogPosting, 대표 주소는 게시할 때의 언어 기준, 검색 노출 대상일 때만)
  const origin = getSiteOrigin();
  const canonicalUrl =
    origin &&
    `${origin}${localizePath(entry.locale, getEncodedComlogEntryPath(project, entry))}`;
  const jsonLd =
    origin &&
    canonicalUrl &&
    page.isIndexable &&
    buildBlogPostingJsonLd({
      url: canonicalUrl,
      title: entry.title,
      description: entry.excerpt,
      image: `${canonicalUrl}/opengraph-image`,
      publishedAt: entry.publishedAt,
      updatedAt: entry.updatedAt,
      authorName: entry.author.name,
      authorUrl: authorProfileUrl,
      tags: entry.tags,
      locale: entry.locale,
      isPartOf: {
        name: project.name,
        url: `${origin}${localizePath(entry.locale, getEncodedComlogProjectPath(project))}`,
      },
    });
  // 머리에 제목을 보여 주므로 본문 맨 앞의 같은 제목은 빼고, 남은 제목에 앵커 id 를 붙임
  const outline = buildPostOutline(
    removeLeadingTitle(entry.content, entry.title),
  );
  const author = (
    <>
      {entry.author.image && (
        <Image
          src={entry.author.image}
          alt=""
          width={32}
          height={32}
          className="size-8 rounded-full"
        />
      )}
      <span className="font-medium text-ink group-hover:underline">
        {entry.author.name}
      </span>
    </>
  );

  return (
    <PageLayout
      header={<MainHeader isSignedIn={Boolean(session)} />}
      footer={<MainFooter />}
    >
      <article className="relative mx-auto w-full max-w-3xl px-5 pt-8 pb-12 pc:px-0 pc:pt-14 pc:pb-20">
        <header className="mb-8 flex flex-col gap-4 pc:mb-12">
          <div className="flex flex-wrap items-center gap-2">
            <LocalizedLink
              href={getComlogProjectPath(project)}
              className="text-[14px] font-medium text-brand hover:underline"
            >
              {project.name}
            </LocalizedLink>
            {entry.isPrivate && <PrivateBadge />}
          </div>
          <h1 className="text-[23px] leading-[1.5] font-bold tracking-[-0.8px] wrap-break-word text-ink pc:text-[32px] pc:tracking-[-1px]">
            {entry.title}
          </h1>
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[13px] text-ink-muted pc:text-[14px]">
            {authorProfileUrl ? (
              <a
                href={authorProfileUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="group flex items-center gap-x-3"
              >
                {author}
              </a>
            ) : (
              author
            )}
            <span aria-hidden="true">·</span>
            <time dateTime={entry.publishedAt.toISOString()}>
              {formatDate(entry.publishedAt, locale)}
            </time>
            {isRepublished && (
              <>
                <span aria-hidden="true">·</span>
                <span>
                  <Trans>수정</Trans>{' '}
                  <time dateTime={entry.updatedAt.toISOString()}>
                    {formatDate(entry.updatedAt, locale)}
                  </time>
                </span>
              </>
            )}
          </div>
        </header>
        {/* PC 에서만 본문 오른쪽에 붙는 목차 (H2 가 없으면 그리지 않음) */}
        <PostToc headings={getTocHeadings(outline.headings)} />
        <PostContent content={outline.content} />
        {pairedPost && (
          <p className="mt-10 rounded border border-line bg-surface px-5 py-4 text-[14px] leading-[1.7] text-ink-muted pc:text-[15px]">
            <LocalizedLink
              href={getPostPath(pairedPost)}
              className="font-medium text-brand hover:underline"
            >
              <Trans>자세한 과정은 이 글에서</Trans>
            </LocalizedLink>
          </p>
        )}
        <div className="mt-12 border-t border-line pt-8">
          <EntryNav project={project} previous={previous} next={next} />
        </div>
        <PostViewRecorder postId={entry.id} kind="comlog" />
        {jsonLd && (
          <script
            type="application/ld+json"
            dangerouslySetInnerHTML={{ __html: serializeJsonLd(jsonLd) }}
          />
        )}
      </article>
    </PageLayout>
  );
}
