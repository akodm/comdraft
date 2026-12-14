import { describe, expect, it } from 'vitest';
import { buildPostMetadata } from '@/lib/posts/metadata';
import type { PublishedPost } from '@/lib/posts/queries';

const post = (overrides: Partial<PublishedPost> = {}): PublishedPost => ({
  id: 'a1B2c3D4e5',
  slug: 'slug',
  title: '제목',
  excerpt: '요약',
  content: { type: 'doc', content: [] },
  visibility: 'public',
  locale: 'ko',
  sourceLocale: 'ko',
  languages: [{ locale: 'ko', slug: 'slug' }],
  publishedAt: new Date('2026-11-01T00:00:00Z'),
  updatedAt: new Date('2026-11-02T00:00:00Z'),
  isBanned: false,
  author: { name: '작성자', image: null, profileUrl: null },
  tags: [],
  ...overrides,
});

describe('buildPostMetadata', () => {
  it('공개 글은 대표 주소와 article', () => {
    const meta = buildPostMetadata(
      post({ visibility: 'public', locale: 'en', slug: 's', id: 'a1B2c3D4e5' }),
      'https://comdraft.vercel.app',
    );

    expect(meta.alternates?.canonical).toBe(
      'https://comdraft.vercel.app/en/posts/s-a1B2c3D4e5',
    );
    expect(meta.openGraph).toMatchObject({
      type: 'article',
      siteName: 'comdraft',
      locale: 'en_US',
    });
    expect(meta.robots).toBeUndefined();
  });

  it('언어가 하나뿐이면 hreflang 을 넣지 않는다 (지금과 같은 대표 주소)', () => {
    const meta = buildPostMetadata(post(), 'https://x');

    expect(meta.alternates).toEqual({
      canonical: 'https://x/ko/posts/slug-a1B2c3D4e5',
    });
  });

  it('번역본이 있으면 대표 주소는 보여 주는 언어, hreflang 은 언어별 주소와 원문 x-default', () => {
    const meta = buildPostMetadata(
      post({
        locale: 'en',
        slug: 'english',
        sourceLocale: 'ko',
        languages: [
          { locale: 'ko', slug: 'slug' },
          { locale: 'en', slug: 'english' },
        ],
      }),
      'https://x',
    );

    expect(meta.alternates).toEqual({
      canonical: 'https://x/en/posts/english-a1B2c3D4e5',
      languages: {
        ko: 'https://x/ko/posts/slug-a1B2c3D4e5',
        en: 'https://x/en/posts/english-a1B2c3D4e5',
        'x-default': 'https://x/ko/posts/slug-a1B2c3D4e5',
      },
    });
    expect(meta.openGraph).toMatchObject({ locale: 'en_US' });
  });

  it('번역본이 없는 화면 언어로 열어도 대표 주소는 원문 언어 주소', () => {
    // 보여 주는 행이 원문(ko)이므로 locale 은 ko
    const meta = buildPostMetadata(post({ locale: 'ko' }), 'https://x');

    expect(meta.alternates?.canonical).toBe(
      'https://x/ko/posts/slug-a1B2c3D4e5',
    );
  });

  it('기술 태그는 키워드와 article:tag 로, 큰 이미지 트위터 카드', () => {
    const meta = buildPostMetadata(
      post({ tags: ['nextjs', 'react'] }),
      'https://x',
    );

    expect(meta.keywords).toEqual(['nextjs', 'react']);
    expect(meta.openGraph).toMatchObject({ tags: ['nextjs', 'react'] });
    expect(meta.twitter).toMatchObject({ card: 'summary_large_image' });
  });

  it('태그가 없으면 키워드를 넣지 않는다', () => {
    expect(buildPostMetadata(post(), 'https://x').keywords).toBeUndefined();
  });

  it('일부 공개는 noindex', () => {
    expect(
      buildPostMetadata(post({ visibility: 'unlisted' }), 'https://x').robots,
    ).toEqual({ index: false });
  });

  it('origin 끝의 슬래시는 제거한다', () => {
    const meta = buildPostMetadata(post(), 'https://x/');

    expect(meta.alternates?.canonical).toBe(
      'https://x/ko/posts/slug-a1B2c3D4e5',
    );
  });

  it('한글 slug 는 대표 주소에서 인코딩한다', () => {
    const meta = buildPostMetadata(post({ slug: '한글' }), 'https://x');

    expect(meta.alternates?.canonical).toBe(
      'https://x/ko/posts/%ED%95%9C%EA%B8%80-a1B2c3D4e5',
    );
  });

  it('임시 조치된 글은 제목·요약·작성자·태그를 메타데이터에 넣지 않고 검색에서 뺀다', () => {
    const meta = buildPostMetadata(
      post({
        isBanned: true,
        tags: ['nextjs'],
        title: '광고 글',
        excerpt: '연락주세요',
        languages: [
          { locale: 'ko', slug: 'slug' },
          { locale: 'en', slug: 'ad' },
        ],
      }),
      'https://comdraft.dev',
    );

    expect(meta).toEqual({ robots: { index: false, follow: false } });
  });
});
