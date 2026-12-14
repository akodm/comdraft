import { describe, expect, it } from 'vitest';
import {
  buildPostLanguageUrls,
  pickTranslation,
} from '@/lib/posts/translations';

const ko = { locale: 'ko' as const, origin: 'original' as const, title: '원문' };
const en = { locale: 'en' as const, origin: 'machine' as const, title: 'EN' };

describe('pickTranslation', () => {
  it('원하는 언어 행이 있으면 그 행', () => {
    expect(pickTranslation([ko, en], 'en')).toBe(en);
  });

  it('원하는 언어 행이 없으면 원문 행', () => {
    expect(pickTranslation([ko], 'en')).toBe(ko);
    expect(pickTranslation([en, ko], 'ko')).toBe(ko);
  });

  it('원문 행도 없으면 null (보정 전 글)', () => {
    expect(pickTranslation([en], 'ko')).toBeNull();
    expect(pickTranslation([], 'ko')).toBeNull();
  });
});

describe('buildPostLanguageUrls', () => {
  const origin = 'https://comdraft.dev';
  const id = 'a1B2c3D4e5';

  it('언어가 하나뿐이면 hreflang 을 넣지 않는다', () => {
    expect(
      buildPostLanguageUrls(origin, id, [{ locale: 'ko', slug: '제목' }], 'ko'),
    ).toBeUndefined();
  });

  it('언어가 둘 이상이면 언어마다 자기 slug 주소, x-default 는 원문 주소', () => {
    expect(
      buildPostLanguageUrls(
        origin,
        id,
        [
          { locale: 'ko', slug: '한글-제목' },
          { locale: 'en', slug: 'english-title' },
        ],
        'ko',
      ),
    ).toEqual({
      ko: `${origin}/ko/posts/${encodeURIComponent('한글-제목-a1B2c3D4e5')}`,
      en: `${origin}/en/posts/english-title-a1B2c3D4e5`,
      'x-default': `${origin}/ko/posts/${encodeURIComponent('한글-제목-a1B2c3D4e5')}`,
    });
  });

  it('slug 가 비면 ID 만 쓴다', () => {
    expect(
      buildPostLanguageUrls(
        origin,
        id,
        [
          { locale: 'ko', slug: '' },
          { locale: 'en', slug: 'title' },
        ],
        'en',
      ),
    ).toEqual({
      ko: `${origin}/ko/posts/${id}`,
      en: `${origin}/en/posts/title-${id}`,
      'x-default': `${origin}/en/posts/title-${id}`,
    });
  });
});
