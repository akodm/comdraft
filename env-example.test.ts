import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';

// .env.example 이 코드가 실제로 읽는 환경 변수와 어긋나지 않게 지키는 검사
// - 코드에서 새 환경 변수를 읽기 시작하면 .env.example 에도 적어야 통과
// - 코드에서 더 읽지 않는 변수는 .env.example 에서도 지우거나 아래 목록에 이유와 함께 둠

const ROOT = process.cwd();
const SOURCE_EXTENSIONS = /\.(ts|tsx|mts|mjs|js)$/;
const TEST_FILE = /\.test\.(ts|tsx|mts)$/;
// 앱 코드가 아닌 폴더 (의존성, 빌드 결과, 문서, 다른 저장소 사본 등)
const SKIPPED_DIRS = new Set([
  'node_modules',
  '.next',
  '.git',
  '.vercel',
  '.superpowers',
  '.coroader',
  '.hallmark',
  '.ua',
  'docs',
  'public',
  'locales',
  'drizzle',
  'coverage',
]);

// Node·Next.js·Vercel·CI 가 알아서 넣는 값 (직접 넣지 않으므로 견본에 없어도 됨)
const PROVIDED_BY_PLATFORM = new Set([
  'NODE_ENV',
  'NEXT_RUNTIME',
  'CI',
  'VERCEL',
  'VERCEL_ENV',
  'NEXT_PUBLIC_VERCEL_ENV',
  'NEXT_PUBLIC_VERCEL_GIT_COMMIT_SHA',
]);

// 코드에 이름이 나오지 않지만 라이브러리·빌드가 직접 읽는 값 (견본에 꼭 있어야 함)
const READ_OUTSIDE_SOURCE = new Set([
  'ANTHROPIC_API_KEY', // @ai-sdk/anthropic (agent.config.ts 의 모델)
  'DOPUS_APPROVAL_SECRET', // dopus 승인 카드 서명
  'ENABLE_EXPERIMENTAL_COREPACK', // Vercel 빌드 (packageManager 의 pnpm 사용)
]);

// 코드가 읽지 않지만 참고용으로 견본에 주석으로 남긴 값
const REFERENCE_ONLY = new Set([
  'GITHUB_APP_NAME',
  'HOMEPAGE_URL',
  'SETUP_URL',
]);

const ENV_READ_PATTERNS = [
  /process\.env\.([A-Z][A-Z0-9_]*)/g,
  /process\.env\[['"]([A-Z][A-Z0-9_]*)['"]\]/g,
  /\benv\.([A-Z][A-Z0-9_]*)/g,
  /requireEnv\(\s*(?:env\s*,\s*)?['"]([A-Z][A-Z0-9_]*)['"]/g,
];

const listSourceFiles = (dir: string): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);

    if (entry.isDirectory()) {
      return SKIPPED_DIRS.has(entry.name) ? [] : listSourceFiles(path);
    }

    return SOURCE_EXTENSIONS.test(entry.name) && !TEST_FILE.test(entry.name)
      ? [path]
      : [];
  });

/** 소스 코드에서 읽는 환경 변수 이름 → 처음 나온 파일 */
export const collectEnvReads = (files: string[]) => {
  const reads = new Map<string, string>();

  for (const file of files) {
    const source = readFileSync(file, 'utf8');

    for (const pattern of ENV_READ_PATTERNS) {
      for (const [, name] of source.matchAll(pattern)) {
        if (!reads.has(name)) {
          reads.set(name, relative(ROOT, file));
        }
      }
    }
  }

  return reads;
};

/** 견본에 적힌 이름 (주석 처리한 `# NAME=` 줄 포함) */
export const parseExampleNames = (content: string) =>
  new Set(
    [...content.matchAll(/^#?\s*([A-Z][A-Z0-9_]*)=/gm)].map(([, name]) => name),
  );

describe('.env.example', () => {
  const reads = collectEnvReads(listSourceFiles(ROOT));
  const exampleNames = parseExampleNames(
    readFileSync(join(ROOT, '.env.example'), 'utf8'),
  );

  it('코드가 읽는 환경 변수를 모두 적어 둠', () => {
    const missing = [...reads]
      .filter(
        ([name]) => !PROVIDED_BY_PLATFORM.has(name) && !exampleNames.has(name),
      )
      .map(([name, file]) => `${name} (${file})`);

    expect(missing, '.env.example 에 없는 환경 변수').toEqual([]);
  });

  it('라이브러리·빌드가 직접 읽는 환경 변수도 적어 둠', () => {
    const missing = [...READ_OUTSIDE_SOURCE].filter(
      (name) => !exampleNames.has(name),
    );

    expect(missing, '.env.example 에 없는 환경 변수').toEqual([]);
  });

  it('아무도 읽지 않는 환경 변수는 남기지 않음', () => {
    const unused = [...exampleNames].filter(
      (name) =>
        !reads.has(name) &&
        !READ_OUTSIDE_SOURCE.has(name) &&
        !REFERENCE_ONLY.has(name),
    );

    expect(unused, '코드가 읽지 않는데 .env.example 에 있는 환경 변수').toEqual(
      [],
    );
  });
});

describe('collectEnvReads / parseExampleNames', () => {
  it('읽는 모양별로 이름을 뽑음', () => {
    const names = [
      ...new Set(
        ENV_READ_PATTERNS.flatMap((pattern) =>
          [
            ...`process.env.ONE; process.env['TWO']; env.THREE; requireEnv('FOUR'); requireEnv(env, 'FIVE'); env.lower`.matchAll(
              pattern,
            ),
          ].map(([, name]) => name),
        ),
      ),
    ];

    expect(names.sort()).toEqual(['FIVE', 'FOUR', 'ONE', 'THREE', 'TWO']);
  });

  it('견본에서 주석 처리한 줄도 이름으로 셈', () => {
    expect([
      ...parseExampleNames(
        '# 설명 줄\nA_KEY="x"\n# B_KEY="y"\n# C_KEY, D_KEY 는 자동\n',
      ),
    ]).toEqual(['A_KEY', 'B_KEY']);
  });
});
