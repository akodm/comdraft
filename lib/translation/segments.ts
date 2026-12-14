import type { JSONContent } from '@tiptap/core';
import type { TranslationSource } from '@/lib/translation/contract';

/**
 * 번역 조각 만들기·검증·재조립 (comdraft-lambda 의 src/translation/segments.ts 와 같게 유지)
 *
 * - 글자를 담는 블록(문단, 제목)마다 조각 하나. 코드 블록·이미지 등 다른 노드는 조각을 만들지 않고 그대로 둠
 * - 조각 안에서 서식이 있는 글자는 <mN>…</mN>, 인라인 코드(code 마크 글자)와 그 밖의 인라인 노드는 <cN/> 자리 표시,
 *   줄바꿈은 <br/>. 글자의 & < > 는 엔티티로 바꿈
 * - 링크 주소·인라인 코드 내용은 조각에 들어가지 않으므로 번역 결과가 바꿀 수 없음
 * - 재조립은 원문 문서를 복사해 조각 자리의 인라인 내용만 바꿈 (노드 종류·속성·순서는 원문 그대로)
 */

export interface Segment {
  id: string;
  text: string;
}

export type SegmentCheck = { ok: true } | { ok: false; reason: string };

// 글자를 담는 블록 (코드 블록은 번역하지 않으므로 넣지 않음)
const TEXT_BLOCKS = new Set(['paragraph', 'heading']);

// 원문 블록의 인라인 내용 한 칸
type SourcePart =
  | { kind: 'text'; text: string }
  | { kind: 'mark'; n: number; node: JSONContent }
  | { kind: 'keep'; n: number; node: JSONContent }
  | { kind: 'br'; node: JSONContent };

// 번역 결과를 읽은 한 칸
type Token =
  | { kind: 'text'; text: string }
  | { kind: 'mark'; n: number; text: string }
  | { kind: 'keep'; n: number }
  | { kind: 'br' };

const escapeText = (value: string) =>
  value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

const unescapeText = (value: string) =>
  value.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');

const hasCodeMark = (node: JSONContent) =>
  (node.marks ?? []).some((mark) => mark.type === 'code');

// 블록의 인라인 내용을 칸으로 (번호는 블록마다 1부터)
const toParts = (block: JSONContent): SourcePart[] => {
  let markCount = 0;
  let keepCount = 0;

  return (block.content ?? []).map((node): SourcePart => {
    if (node.type === 'hardBreak') {
      return { kind: 'br', node };
    }

    if (node.type === 'text' && !hasCodeMark(node)) {
      const value = node.text ?? '';

      if ((node.marks ?? []).length === 0) {
        return { kind: 'text', text: value };
      }

      markCount += 1;
      return { kind: 'mark', n: markCount, node };
    }

    keepCount += 1;
    return { kind: 'keep', n: keepCount, node };
  });
};

// 번역할 글자가 있는 칸 (공백만 있거나 코드뿐이면 조각을 만들지 않음)
const hasTranslatableText = (parts: SourcePart[]) =>
  parts.some(
    (part) =>
      (part.kind === 'text' && part.text.trim() !== '') ||
      (part.kind === 'mark' && (part.node.text ?? '').trim() !== ''),
  );

const serialize = (parts: SourcePart[]) =>
  parts
    .map((part) => {
      switch (part.kind) {
        case 'text':
          return escapeText(part.text);
        case 'mark':
          return `<m${part.n}>${escapeText(part.node.text ?? '')}</m${part.n}>`;
        case 'keep':
          return `<c${part.n}/>`;
        case 'br':
          return '<br/>';
      }
    })
    .join('');

// 문서 순서대로 조각이 될 블록을 찾아 방문 (재조립도 같은 순서를 씀)
const visitSegmentBlocks = (
  node: JSONContent,
  visit: (block: JSONContent, parts: SourcePart[]) => void,
) => {
  if (node.type && TEXT_BLOCKS.has(node.type)) {
    const parts = toParts(node);

    if (hasTranslatableText(parts)) {
      visit(node, parts);
    }

    return;
  }

  for (const child of node.content ?? []) {
    visitSegmentBlocks(child, visit);
  }
};

/** 원문 문서에서 번역할 조각 (블록 순서대로 id b0, b1, …) */
export const extractSegments = (source: TranslationSource): Segment[] => {
  const segments: Segment[] = [];

  visitSegmentBlocks(source.content, (_, parts) => {
    segments.push({ id: `b${segments.length}`, text: serialize(parts) });
  });

  return segments;
};

/** 번역할 글자 수 (코드 블록·인라인 코드·태그 제외, 글자 상한 검사용) */
export const countTranslatableChars = (source: TranslationSource): number => {
  let count = 0;

  visitSegmentBlocks(source.content, (_, parts) => {
    for (const part of parts) {
      if (part.kind === 'text') count += Array.from(part.text).length;
      if (part.kind === 'mark')
        count += Array.from(part.node.text ?? '').length;
    }
  });

  return count;
};

// 알아보는 태그, 그리고 태그처럼 시작하지만 모르는 것(< 뒤 글자나 /)
const TAG_PATTERN = /<m(\d+)>|<\/m(\d+)>|<c(\d+)\/>|<br\/>|<(?=[A-Za-z/!?])/g;

// 번역 결과 한 조각을 칸으로 (형식이 틀리면 이유 문자열)
const tokenize = (value: string): Token[] | string => {
  const tokens: Token[] = [];
  let open: { n: number; text: string } | null = null;
  let cursor = 0;

  const pushText = (raw: string) => {
    if (raw === '') return;
    const textValue = unescapeText(raw);

    if (open) {
      open.text += textValue;
      return;
    }

    const last = tokens.at(-1);

    if (last?.kind === 'text') {
      last.text += textValue;
    } else {
      tokens.push({ kind: 'text', text: textValue });
    }
  };

  for (const match of value.matchAll(TAG_PATTERN)) {
    pushText(value.slice(cursor, match.index));
    cursor = match.index + match[0].length;

    const [, openN, closeN, keepN] = match;

    if (openN !== undefined) {
      if (open) return 'nested_tag';
      open = { n: Number(openN), text: '' };
    } else if (closeN !== undefined) {
      if (!open || open.n !== Number(closeN)) return 'unmatched_close';
      tokens.push({ kind: 'mark', n: open.n, text: open.text });
      open = null;
    } else if (keepN !== undefined) {
      if (open) return 'tag_inside_mark';
      tokens.push({ kind: 'keep', n: Number(keepN) });
    } else if (match[0] === '<br/>') {
      if (open) return 'tag_inside_mark';
      tokens.push({ kind: 'br' });
    } else {
      return 'unknown_tag';
    }
  }

  pushText(value.slice(cursor));

  return open ? 'unclosed_tag' : tokens;
};

// 태그 구성 (서식 번호, 자리 표시 번호, 줄바꿈 수)을 비교용 문자열로
const tagSignature = (tokens: Token[]) => {
  const marks = tokens.flatMap((t) => (t.kind === 'mark' ? [t.n] : []));
  const keeps = tokens.flatMap((t) => (t.kind === 'keep' ? [t.n] : []));
  const breaks = tokens.filter((t) => t.kind === 'br').length;

  return JSON.stringify({
    marks: marks.sort((a, b) => a - b),
    keeps: keeps.sort((a, b) => a - b),
    breaks,
  });
};

/**
 * 번역 결과가 원문 조각과 같은 구조인지 (하나라도 어긋나면 실패)
 * - 조각 id 집합이 같음
 * - 조각마다 서식 태그·자리 표시는 같은 번호가 한 번씩, 줄바꿈 수가 같음, 중첩·모르는 태그 없음 (순서는 바뀌어도 됨)
 */
export const validateTranslatedSegments = (
  source: Segment[],
  translated: Segment[],
): SegmentCheck => {
  const byId = new Map<string, Segment>();

  for (const segment of translated) {
    if (byId.has(segment.id)) return { ok: false, reason: 'duplicate_segment' };
    byId.set(segment.id, segment);
  }

  if (byId.size !== source.length) {
    return { ok: false, reason: 'segment_count' };
  }

  for (const original of source) {
    const result = byId.get(original.id);

    if (!result) return { ok: false, reason: 'missing_segment' };

    const expected = tokenize(original.text);
    const actual = tokenize(result.text);

    if (typeof actual === 'string') return { ok: false, reason: actual };
    if (typeof expected === 'string')
      return { ok: false, reason: 'source_format' };
    if (tagSignature(expected) !== tagSignature(actual)) {
      return { ok: false, reason: 'tag_mismatch' };
    }
  }

  return { ok: true };
};

// 번역 칸을 원문 칸의 노드로 다시 만듦 (빈 글자는 노드를 만들지 않음)
const rebuildInline = (parts: SourcePart[], tokens: Token[]): JSONContent[] => {
  const marks = new Map<number, JSONContent>();
  const keeps = new Map<number, JSONContent>();
  const breaks: JSONContent[] = [];

  for (const part of parts) {
    if (part.kind === 'mark') marks.set(part.n, part.node);
    if (part.kind === 'keep') keeps.set(part.n, part.node);
    if (part.kind === 'br') breaks.push(part.node);
  }

  return tokens.flatMap((token): JSONContent[] => {
    switch (token.kind) {
      case 'text':
        return token.text ? [{ type: 'text', text: token.text }] : [];
      case 'mark': {
        const node = marks.get(token.n);

        return node && token.text
          ? [{ ...structuredClone(node), text: token.text }]
          : [];
      }
      case 'keep': {
        const node = keeps.get(token.n);

        return node ? [structuredClone(node)] : [];
      }
      case 'br': {
        const node = breaks.shift();

        return [node ? structuredClone(node) : { type: 'hardBreak' }];
      }
    }
  });
};

/**
 * 번역 조각을 원문 문서 자리에 넣은 새 문서 (validateTranslatedSegments 를 통과한 결과를 넣을 것)
 * - 원문 문서는 바꾸지 않음
 */
export const applySegments = (
  source: TranslationSource,
  translated: Segment[],
): TranslationSource => {
  const content = structuredClone(source.content);
  const byId = new Map(translated.map((segment) => [segment.id, segment]));
  let index = 0;

  visitSegmentBlocks(content, (block, parts) => {
    const segment = byId.get(`b${index}`);
    index += 1;

    const tokens = segment ? tokenize(segment.text) : null;

    if (!tokens || typeof tokens === 'string') {
      return;
    }

    const inline = rebuildInline(parts, tokens);

    if (inline.length > 0) {
      block.content = inline;
    } else {
      delete block.content;
    }
  });

  return { content };
};
