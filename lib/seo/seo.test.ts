import { describe, expect, it } from 'vitest';
import { isAuthorizedCronRequest } from '@/lib/seo/cron';
import {
  buildBlogPostingJsonLd,
  buildComlogProjectJsonLd,
  serializeJsonLd,
} from '@/lib/seo/json-ld';
import { buildWebsiteOpenGraph } from '@/lib/seo/open-graph';
import { truncateOgText } from '@/lib/seo/og-text';
import { buildRobots } from '@/lib/seo/robots';
import {
  buildComlogSitemapEntries,
  buildSitemapEntries,
} from '@/lib/seo/sitemap';
import { buildLocalizedAlternates } from '@/lib/seo/urls';

const ORIGIN = 'https://comdraft.dev';

describe('buildLocalizedAlternates', () => {
  it('언어별 주소와 x-default(언어 없는 루트)를 만든다', () => {
    expect(buildLocalizedAlternates(ORIGIN, '/', 'en')).toEqual({
      canonical: 'https://comdraft.dev/en',
      languages: {
        ko: 'https://comdraft.dev/ko',
        en: 'https://comdraft.dev/en',
        'x-default': 'https://comdraft.dev/',
      },
    });
  });

  it('하위 경로와 쿼리는 모든 언어 주소에 붙고 x-default 에도 붙는다', () => {
    expect(buildLocalizedAlternates(ORIGIN, '/posts', 'ko', '?page=2')).toEqual(
      {
        canonical: 'https://comdraft.dev/ko/posts?page=2',
        languages: {
          ko: 'https://comdraft.dev/ko/posts?page=2',
          en: 'https://comdraft.dev/en/posts?page=2',
          'x-default': 'https://comdraft.dev/posts?page=2',
        },
      },
    );
  });
});

describe('buildSitemapEntries', () => {
  const updatedAt = new Date('2026-11-10T00:00:00Z');
  const translatedAt = new Date('2026-11-12T00:00:00Z');
  const entries = buildSitemapEntries(ORIGIN, [
    {
      id: 'a1B2c3D4e5',
      sourceLocale: 'en',
      languages: [{ locale: 'en', slug: '한글 제목', updatedAt }],
    },
    {
      id: 'b1B2c3D4e5',
      sourceLocale: 'ko',
      languages: [
        { locale: 'ko', slug: '원문', updatedAt },
        { locale: 'en', slug: 'original', updatedAt: translatedAt },
      ],
    },
  ]);

  it('메인·목록·개인정보처리방침·이용약관은 언어마다 한 줄씩, 서로를 hreflang 으로 가리킨다', () => {
    const home = entries.find((e) => e.url === 'https://comdraft.dev/ko');

    expect(home?.alternates?.languages).toEqual({
      ko: 'https://comdraft.dev/ko',
      en: 'https://comdraft.dev/en',
    });
    expect(entries.map((e) => e.url).slice(0, 8)).toEqual([
      'https://comdraft.dev/ko',
      'https://comdraft.dev/en',
      'https://comdraft.dev/ko/posts',
      'https://comdraft.dev/en/posts',
      'https://comdraft.dev/ko/privacy',
      'https://comdraft.dev/en/privacy',
      'https://comdraft.dev/ko/terms',
      'https://comdraft.dev/en/terms',
    ]);
  });

  it('게시글은 게시 언어의 인코딩된 대표 주소와 수정 시각', () => {
    expect(entries[8]).toEqual({
      url: `https://comdraft.dev/en/posts/${encodeURIComponent('한글 제목-a1B2c3D4e5')}`,
      lastModified: updatedAt,
      changeFrequency: 'monthly',
    });
  });

  it('번역본이 있는 글은 언어 행마다 한 줄(그 언어 본문의 수정 시각), 서로를 hreflang 으로 가리키고 x-default 는 원문', () => {
    const languages = {
      ko: `https://comdraft.dev/ko/posts/${encodeURIComponent('원문-b1B2c3D4e5')}`,
      en: 'https://comdraft.dev/en/posts/original-b1B2c3D4e5',
      'x-default': `https://comdraft.dev/ko/posts/${encodeURIComponent('원문-b1B2c3D4e5')}`,
    };

    expect(entries.slice(9)).toEqual([
      {
        url: languages.ko,
        lastModified: updatedAt,
        changeFrequency: 'monthly',
        alternates: { languages },
      },
      {
        url: languages.en,
        lastModified: translatedAt,
        changeFrequency: 'monthly',
        alternates: { languages },
      },
    ]);
  });
});

describe('buildComlogSitemapEntries', () => {
  const projectId = '0f8fad5b-d9cb-469f-a165-70867728950e';
  const updatedAt = new Date('2026-11-20T00:00:00Z');
  const entries = buildComlogSitemapEntries(ORIGIN, {
    projects: [{ id: projectId, slug: '프로젝트', updatedAt }],
    entries: [
      {
        project: { id: projectId, slug: '프로젝트' },
        id: 'a1B2c3D4e5',
        slug: '회차',
        locale: 'en',
        updatedAt,
      },
    ],
  });
  const projectSegment = encodeURIComponent(`프로젝트-${projectId}`);

  it('목록과 프로젝트 페이지는 언어마다 한 줄씩 hreflang 으로 묶는다', () => {
    expect(entries.slice(0, 4).map((e) => e.url)).toEqual([
      'https://comdraft.dev/ko/comlog',
      'https://comdraft.dev/en/comlog',
      `https://comdraft.dev/ko/comlog/${projectSegment}`,
      `https://comdraft.dev/en/comlog/${projectSegment}`,
    ]);
    expect(entries[2]).toEqual({
      url: `https://comdraft.dev/ko/comlog/${projectSegment}`,
      lastModified: updatedAt,
      alternates: {
        languages: {
          ko: `https://comdraft.dev/ko/comlog/${projectSegment}`,
          en: `https://comdraft.dev/en/comlog/${projectSegment}`,
        },
      },
    });
  });

  it('회차는 게시 언어의 인코딩된 대표 주소와 수정 시각', () => {
    expect(entries[4]).toEqual({
      url: `https://comdraft.dev/en/comlog/${projectSegment}/${encodeURIComponent('회차-a1B2c3D4e5')}`,
      lastModified: updatedAt,
      changeFrequency: 'monthly',
    });
  });
});

describe('buildRobots', () => {
  it('비공개 화면과 API 를 막고 사이트맵 주소를 알린다', () => {
    expect(buildRobots(ORIGIN)).toEqual({
      rules: {
        userAgent: '*',
        allow: '/',
        disallow: ['/api/', '/*/dashboard', '/*/onboarding', '/*/sign-in'],
      },
      sitemap: 'https://comdraft.dev/sitemap.xml',
      host: 'https://comdraft.dev',
    });
  });
});

describe('isAuthorizedCronRequest', () => {
  it('Bearer 비밀 값이 같을 때만 허용', () => {
    expect(isAuthorizedCronRequest('Bearer s3cret', 's3cret')).toBe(true);
    expect(isAuthorizedCronRequest('Bearer wrong', 's3cret')).toBe(false);
    expect(isAuthorizedCronRequest(null, 's3cret')).toBe(false);
  });

  it('비밀 값이 설정되지 않았으면 항상 거절', () => {
    expect(isAuthorizedCronRequest('Bearer undefined', undefined)).toBe(false);
    expect(isAuthorizedCronRequest('Bearer ', '')).toBe(false);
  });
});

describe('JSON-LD', () => {
  it('BlogPosting 에 제목·설명·주소·작성자·시각·태그를 담는다', () => {
    expect(
      buildBlogPostingJsonLd({
        url: 'https://comdraft.dev/ko/posts/s-a1B2c3D4e5',
        title: '제목',
        description: '요약',
        image: 'https://comdraft.dev/ko/posts/s-a1B2c3D4e5/opengraph-image',
        publishedAt: new Date('2026-11-01T00:00:00Z'),
        updatedAt: new Date('2026-11-02T00:00:00Z'),
        authorName: '작성자',
        authorUrl: 'https://github.com/akodm',
        tags: ['nextjs', 'react'],
        locale: 'ko',
      }),
    ).toEqual({
      '@context': 'https://schema.org',
      '@type': 'BlogPosting',
      headline: '제목',
      description: '요약',
      url: 'https://comdraft.dev/ko/posts/s-a1B2c3D4e5',
      mainEntityOfPage: 'https://comdraft.dev/ko/posts/s-a1B2c3D4e5',
      image: 'https://comdraft.dev/ko/posts/s-a1B2c3D4e5/opengraph-image',
      datePublished: '2026-11-01T00:00:00.000Z',
      dateModified: '2026-11-02T00:00:00.000Z',
      inLanguage: 'ko',
      keywords: 'nextjs, react',
      author: {
        '@type': 'Person',
        name: '작성자',
        url: 'https://github.com/akodm',
      },
    });
  });

  it('작성자 주소와 태그가 없으면 그 항목을 뺀다', () => {
    const ld = buildBlogPostingJsonLd({
      url: 'u',
      title: 't',
      description: 'd',
      image: 'i',
      publishedAt: new Date(0),
      updatedAt: new Date(0),
      authorName: 'a',
      authorUrl: null,
      tags: [],
      locale: 'en',
    });

    expect(ld.author).toEqual({ '@type': 'Person', name: 'a' });
    expect(ld).not.toHaveProperty('keywords');
  });

  it('회차는 속한 프로젝트를 isPartOf 로 가리킨다', () => {
    const ld = buildBlogPostingJsonLd({
      url: 'u',
      title: 't',
      description: 'd',
      image: 'i',
      publishedAt: new Date(0),
      updatedAt: new Date(0),
      authorName: 'a',
      authorUrl: null,
      tags: [],
      locale: 'ko',
      isPartOf: { name: 'comdraft', url: 'p' },
    });

    expect(ld.isPartOf).toEqual({
      '@type': 'CollectionPage',
      name: 'comdraft',
      url: 'p',
    });
  });

  it('comlog 프로젝트는 CollectionPage 로 이름·소개·기술 스택·작성자를 담는다', () => {
    expect(
      buildComlogProjectJsonLd({
        url: 'u',
        name: 'comdraft',
        description: '',
        image: 'i',
        updatedAt: new Date(0),
        authorName: 'a',
        authorUrl: 'https://github.com/akodm',
        techStack: ['nextjs'],
      }),
    ).toEqual({
      '@context': 'https://schema.org',
      '@type': 'CollectionPage',
      name: 'comdraft',
      url: 'u',
      image: 'i',
      dateModified: '1970-01-01T00:00:00.000Z',
      keywords: 'nextjs',
      author: {
        '@type': 'Person',
        name: 'a',
        url: 'https://github.com/akodm',
      },
    });
  });

  it('script 안에 넣어도 태그가 닫히지 않도록 < 를 이스케이프', () => {
    const text = serializeJsonLd({ headline: '</script><script>alert(1)' });

    expect(text).not.toContain('</script>');
    expect(JSON.parse(text)).toEqual({ headline: '</script><script>alert(1)' });
  });
});

describe('buildWebsiteOpenGraph', () => {
  it('사이트 이름과 언어, 다른 언어를 함께 담는다', () => {
    expect(
      buildWebsiteOpenGraph({
        locale: 'en',
        title: 't',
        description: 'd',
        url: 'https://comdraft.dev/en',
      }),
    ).toEqual({
      type: 'website',
      siteName: 'comdraft',
      locale: 'en_US',
      alternateLocale: ['ko_KR'],
      title: 't',
      description: 'd',
      url: 'https://comdraft.dev/en',
    });
  });
});

describe('truncateOgText', () => {
  it('길이 안이면 그대로', () => {
    expect(truncateOgText('짧은 제목', 10)).toBe('짧은 제목');
  });

  it('넘으면 코드 포인트 기준으로 자르고 말줄임표', () => {
    expect(truncateOgText('가'.repeat(12), 10)).toBe(`${'가'.repeat(9)}…`);
    expect(Array.from(truncateOgText('😀'.repeat(12), 10))).toHaveLength(10);
  });
});
