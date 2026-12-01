import type { Locale } from '@/lib/i18n/config';

interface BlogPostingInput {
  url: string;
  title: string;
  description: string;
  image: string;
  publishedAt: Date;
  updatedAt: Date;
  authorName: string;
  // 작성자 GitHub 프로필 (없으면 넣지 않음)
  authorUrl: string | null;
  tags: string[];
  locale: Locale;
  // comlog 회차가 속한 프로젝트 페이지 (일반 게시글은 없음)
  isPartOf?: { name: string; url: string };
}

// 작성자 (GitHub 프로필 주소가 없으면 넣지 않음)
const person = (name: string, url: string | null) => ({
  '@type': 'Person',
  name,
  ...(url ? { url } : {}),
});

// 게시글·comlog 회차 상세의 구조화 데이터 (schema.org BlogPosting)
export const buildBlogPostingJsonLd = (input: BlogPostingInput) => ({
  '@context': 'https://schema.org',
  '@type': 'BlogPosting',
  headline: input.title,
  description: input.description,
  url: input.url,
  mainEntityOfPage: input.url,
  image: input.image,
  datePublished: input.publishedAt.toISOString(),
  dateModified: input.updatedAt.toISOString(),
  inLanguage: input.locale,
  ...(input.tags.length > 0 ? { keywords: input.tags.join(', ') } : {}),
  author: person(input.authorName, input.authorUrl),
  ...(input.isPartOf
    ? {
        isPartOf: {
          '@type': 'CollectionPage',
          name: input.isPartOf.name,
          url: input.isPartOf.url,
        },
      }
    : {}),
});

interface ComlogProjectInput {
  url: string;
  name: string;
  description: string;
  image: string;
  updatedAt: Date;
  authorName: string;
  authorUrl: string | null;
  techStack: string[];
}

/**
 * comlog 프로젝트 페이지의 구조화 데이터 (회차를 모은 페이지라 schema.org CollectionPage)
 * - 작성자는 프로젝트의 작성자 표시 설정을 따른 값
 */
export const buildComlogProjectJsonLd = (input: ComlogProjectInput) => ({
  '@context': 'https://schema.org',
  '@type': 'CollectionPage',
  name: input.name,
  ...(input.description ? { description: input.description } : {}),
  url: input.url,
  image: input.image,
  dateModified: input.updatedAt.toISOString(),
  ...(input.techStack.length > 0
    ? { keywords: input.techStack.join(', ') }
    : {}),
  author: person(input.authorName, input.authorUrl),
});

/**
 * `<script type="application/ld+json">` 에 넣을 문자열
 * - 제목처럼 사용자가 쓴 값에 `</script>` 가 들어 있어도 태그가 닫히지 않도록 `<` 를 이스케이프
 */
export const serializeJsonLd = (data: object): string =>
  JSON.stringify(data).replace(/</g, '\\u003c');
