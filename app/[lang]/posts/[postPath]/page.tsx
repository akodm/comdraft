import type { Metadata } from 'next';
import Image from 'next/image';
import { notFound } from 'next/navigation';
import { msg } from '@lingui/core/macro';
import { Trans } from '@lingui/react/macro';
import PageLayout from '@/components/layout/page-layout';
import MainFooter from '@/components/main/main-footer';
import MainHeader from '@/components/main/main-header';
import PostContent from '@/components/posts/post-content';
import PostToc from '@/components/posts/post-toc';
import PostViewRecorder from '@/components/posts/post-view-recorder';
import { getSession } from '@/lib/auth/session';
import { formatDate } from '@/lib/dashboard/format';
import { localizedPermanentRedirect } from '@/lib/i18n/request';
import { getLocale, initLingui } from '@/lib/i18n/server';
import { buildPostMetadata, getSiteOrigin } from '@/lib/posts/metadata';
import { buildBlogPostingJsonLd, serializeJsonLd } from '@/lib/seo/json-ld';
import { removeLeadingTitle } from '@/lib/posts/post-content';
import { buildPostOutline, getTocHeadings } from '@/lib/posts/post-outline';
import { getEncodedPostPath, parsePostPath } from '@/lib/posts/post-path';
import { getPublishedPost } from '@/lib/posts/queries';
import { getPostLanguageUrl } from '@/lib/posts/translations';

interface PostPageProps {
  params: Promise<{ postPath: string }>;
}

// 주소 세그먼트를 디코드해 slug 와 ID 로 나눔 (형식이 틀리면 null)
const parseSegment = (segment: string) => {
  try {
    return parsePostPath(decodeURIComponent(segment));
  } catch {
    // 잘못된 퍼센트 인코딩
    return null;
  }
};

export async function generateMetadata({
  params,
}: PostPageProps): Promise<Metadata> {
  const parsed = parseSegment((await params).postPath);
  const post = parsed
    ? await getPublishedPost(parsed.id, await getLocale())
    : null;
  const origin = getSiteOrigin();

  if (!post || !origin) return {};

  if (post.isBanned) {
    const i18n = await initLingui();

    return { ...buildPostMetadata(post, origin), title: i18n._(BANNED_TITLE) };
  }

  return buildPostMetadata(post, origin);
}

// 임시 조치된 글의 페이지 제목 (내용 대신 안내)
const BANNED_TITLE = msg`임시 조치된 게시글`;

export default async function PostPage({ params }: PostPageProps) {
  await initLingui();
  const locale = await getLocale();
  const parsed = parseSegment((await params).postPath);

  if (!parsed) notFound();

  // 화면 언어 본문이 있으면 그 본문, 없으면 원문
  const post = await getPublishedPost(parsed.id, locale);

  if (!post) notFound();

  const session = await getSession();

  // 임시 조치된 글은 제목·작성자·본문 없이 안내만 (조회도 세지 않음)
  // slug 리다이렉트보다 먼저 확인해 리다이렉트 주소로 제목(slug)이 드러나지 않게 함
  if (post.isBanned) {
    return (
      <PageLayout
        header={<MainHeader isSignedIn={Boolean(session)} />}
        footer={<MainFooter />}
      >
        <section className="mx-auto flex w-full max-w-3xl flex-1 items-center justify-center px-5 py-24 pc:px-0 pc:py-32">
          <p className="text-center text-[15px] leading-[1.8] break-keep text-ink-muted pc:text-[16px]">
            <Trans>해당 게시글은 임시 조치된 게시글입니다.</Trans>
          </p>
        </section>
      </PageLayout>
    );
  }

  // slug 는 제목이 바뀌거나 언어마다 다르므로, 보여 주는 언어 행의 slug 와 다르면 그 주소로 영구 이동
  if (parsed.slug !== post.slug) {
    await localizedPermanentRedirect(getEncodedPostPath(post));
  }

  const isRepublished = post.updatedAt.getTime() > post.publishedAt.getTime();
  // 글쓴이가 프로필을 보이기로 했으면 아바타·이름을 GitHub 프로필 새 탭 링크로
  const authorProfileUrl = post.author.profileUrl;
  // 검색 결과의 글 정보 (schema.org BlogPosting, 대표 주소는 보여 주는 언어 행 기준)
  const origin = getSiteOrigin();
  const canonicalUrl = origin && getPostLanguageUrl(origin, post.id, post);
  const jsonLd =
    canonicalUrl &&
    buildBlogPostingJsonLd({
      url: canonicalUrl,
      title: post.title,
      description: post.excerpt,
      image: `${canonicalUrl}/opengraph-image`,
      publishedAt: post.publishedAt,
      updatedAt: post.updatedAt,
      authorName: post.author.name,
      authorUrl: authorProfileUrl,
      tags: post.tags,
      locale: post.locale,
    });
  // 머리에 제목을 보여 주므로 본문 맨 앞의 같은 제목은 빼고, 남은 제목에 앵커 id 를 붙임
  const outline = buildPostOutline(
    removeLeadingTitle(post.content, post.title),
  );
  const author = (
    <>
      {post.author.image && (
        <Image
          src={post.author.image}
          alt=""
          width={32}
          height={32}
          className="size-8 rounded-full"
        />
      )}
      <span className="font-medium text-ink group-hover:underline">
        {post.author.name}
      </span>
    </>
  );

  return (
    <PageLayout
      header={<MainHeader isSignedIn={Boolean(session)} />}
      footer={<MainFooter />}
    >
      <article
        // 보여 주는 본문의 언어 (화면 언어와 다를 수 있음)
        lang={post.locale}
        className="relative mx-auto w-full max-w-3xl px-5 pt-8 pb-12 pc:px-0 pc:pt-14 pc:pb-20"
      >
        <header className="mb-8 flex flex-col gap-4 pc:mb-12">
          <h1 className="text-[23px] leading-[1.5] font-bold tracking-[-0.8px] wrap-break-word text-ink pc:text-[32px] pc:tracking-[-1px]">
            {post.title}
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
            <time dateTime={post.publishedAt.toISOString()}>
              {formatDate(post.publishedAt, locale)}
            </time>
            {isRepublished && (
              <>
                <span aria-hidden="true">·</span>
                <span>
                  <Trans>수정</Trans>{' '}
                  <time dateTime={post.updatedAt.toISOString()}>
                    {formatDate(post.updatedAt, locale)}
                  </time>
                </span>
              </>
            )}
          </div>
        </header>
        {/* PC 에서만 본문 오른쪽에 붙는 목차 (H2 가 없으면 그리지 않음) */}
        <PostToc headings={getTocHeadings(outline.headings)} />
        <PostContent content={outline.content} />
        <PostViewRecorder postId={post.id} />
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
