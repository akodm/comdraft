import { describe, expect, it } from 'vitest';
import { buildTranslatedValues } from '@/lib/translation/values';

describe('buildTranslatedValues', () => {
  it('첫 제목에서 제목·slug, 문단에서 요약', () => {
    expect(
      buildTranslatedValues({
        type: 'doc',
        content: [
          {
            type: 'heading',
            attrs: { level: 1 },
            content: [{ type: 'text', text: 'Hello  World!' }],
          },
          {
            type: 'paragraph',
            content: [{ type: 'text', text: 'First   line.' }],
          },
        ],
      }),
    ).toEqual({
      title: 'Hello World!',
      slug: 'hello-world',
      excerpt: 'First line.',
    });
  });

  it('글자가 없으면 null', () => {
    expect(buildTranslatedValues({ type: 'doc', content: [] })).toBeNull();
  });
});
