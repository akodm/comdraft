import { createVerify, generateKeyPairSync } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  buildFirewallEventsUrl,
  fetchFirewallSummary,
  summarizeFirewallEvents,
} from '@/lib/report/firewall';
import { buildWeeklyReport } from '@/lib/report/format';
import {
  groupPagePaths,
  parseGa4Daily,
  parseGa4Ranking,
  parseGa4Totals,
} from '@/lib/report/ga4';
import {
  buildServiceAccountAssertion,
  normalizePrivateKey,
  readServiceAccountPrivateKey,
} from '@/lib/report/google-auth';
import { getReportPeriod } from '@/lib/report/period';
import { summarizeSearchDays } from '@/lib/report/search-console';
import { buildSnsPublishBody, parseSnsRegion } from '@/lib/report/sns';

// 한국 시간 11/23(월) 10:05 에 실행
const NOW = new Date('2026-11-23T01:05:00Z');

describe('getReportPeriod', () => {
  it('한국 시간 기준으로 지난주(어제까지 7일)와 그 전 주를 정한다', () => {
    const period = getReportPeriod(NOW);

    expect(period.reportDate).toBe('2026-11-23');
    expect(period.last7).toEqual({ start: '2026-11-16', end: '2026-11-22' });
    expect(period.prev7).toEqual({ start: '2026-11-09', end: '2026-11-15' });
  });

  it('두 주를 한국 시간 0시 기준 UTC 시각 범위로 돌려준다', () => {
    const { last7Range, prev7Range } = getReportPeriod(NOW);

    expect(last7Range.start.toISOString()).toBe('2026-11-15T15:00:00.000Z');
    expect(last7Range.end.toISOString()).toBe('2026-11-22T15:00:00.000Z');
    expect(prev7Range.start.toISOString()).toBe('2026-11-08T15:00:00.000Z');
    expect(prev7Range.end.toISOString()).toBe('2026-11-15T15:00:00.000Z');
  });

  it('UTC 로는 아직 전날이어도 한국 날짜로 계산한다 (자정 직후)', () => {
    const period = getReportPeriod(new Date('2026-11-30T15:10:00Z'));

    expect(period.reportDate).toBe('2026-12-01');
    expect(period.last7.end).toBe('2026-11-30');
  });
});

describe('parseGa4Totals', () => {
  it('이름 붙인 기간별 합계를 읽고, 행이 없는 기간은 0 으로 둔다', () => {
    const totals = parseGa4Totals(
      {
        rows: [
          {
            dimensionValues: [{ value: 'yesterday' }],
            metricValues: [{ value: '22' }, { value: '23' }, { value: '37' }],
          },
          {
            dimensionValues: [{ value: 'last7' }],
            metricValues: [
              { value: '120' },
              { value: '130' },
              { value: '300' },
            ],
          },
        ],
      },
      ['yesterday', 'dayBefore', 'last7', 'prev7'],
    );

    expect(totals.yesterday).toEqual({
      activeUsers: 22,
      sessions: 23,
      pageViews: 37,
    });
    expect(totals.last7.pageViews).toBe(300);
    expect(totals.dayBefore).toEqual({
      activeUsers: 0,
      sessions: 0,
      pageViews: 0,
    });
  });
});

describe('parseGa4Ranking', () => {
  it('첫 차원 값과 첫 지표 값을 순위로 읽는다', () => {
    expect(
      parseGa4Ranking({
        rows: [
          {
            dimensionValues: [{ value: '/ko' }],
            metricValues: [{ value: '18' }],
          },
          {
            dimensionValues: [{ value: '/en' }],
            metricValues: [{ value: '4' }],
          },
        ],
      }),
    ).toEqual([
      { label: '/ko', value: 18 },
      { label: '/en', value: 4 },
    ]);
  });

  it('행이 없으면 빈 목록', () => {
    expect(parseGa4Ranking({})).toEqual([]);
  });
});

describe('parseGa4Daily', () => {
  it('YYYYMMDD 를 날짜로 바꾸고 데이터가 없는 날은 0 으로 채운다', () => {
    expect(
      parseGa4Daily(
        {
          rows: [
            {
              dimensionValues: [{ value: '20261120' }],
              metricValues: [{ value: '3' }, { value: '4' }, { value: '9' }],
            },
          ],
        },
        { start: '2026-11-19', end: '2026-11-20' },
      ),
    ).toEqual([
      { date: '2026-11-19', activeUsers: 0, sessions: 0, pageViews: 0 },
      { date: '2026-11-20', activeUsers: 3, sessions: 4, pageViews: 9 },
    ]);
  });

  it('월을 넘는 기간도 모든 날을 채운다', () => {
    const days = parseGa4Daily({}, { start: '2026-10-30', end: '2026-11-02' });

    expect(days.map((day) => day.date)).toEqual([
      '2026-10-30',
      '2026-10-31',
      '2026-11-01',
      '2026-11-02',
    ]);
  });
});

describe('groupPagePaths', () => {
  it('주소의 UUID 를 :id 로 묶어 합치고 상위 개수만 남긴다', () => {
    expect(
      groupPagePaths(
        [
          { label: '/en', value: 27 },
          {
            label:
              '/ko/dashboard/repositories/ffd5610a-8d0d-41c1-b65a-3c7a71ab7e7f/drafts/15ca4d4f-afb4-4af2-b1c2-26042b81f9ac',
            value: 7,
          },
          {
            label:
              '/ko/dashboard/repositories/0b7c2e4a-1111-4222-8333-944455556666/drafts/aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee',
            value: 5,
          },
          { label: '/ko', value: 15 },
          { label: '/ko/posts/hello-world-abc123', value: 1 },
        ],
        3,
      ),
    ).toEqual([
      { label: '/en', value: 27 },
      { label: '/ko', value: 15 },
      { label: '/ko/dashboard/repositories/:id/drafts/:id', value: 12 },
    ]);
  });
});

describe('summarizeSearchDays', () => {
  const day = (
    date: string,
    clicks: number,
    impressions: number,
    position = 0,
  ) => ({
    keys: [date],
    clicks,
    impressions,
    ctr: impressions ? clicks / impressions : 0,
    position,
  });

  it('가장 최근 날짜와 그날까지 7일, 그 전 7일을 합친다', () => {
    const summary = summarizeSearchDays([
      day('2026-11-01', 9, 90, 5),
      day('2026-11-07', 1, 10, 20),
      day('2026-11-08', 2, 40, 10),
      day('2026-11-14', 1, 10, 4),
    ]);

    expect(summary.latestDate).toBe('2026-11-14');
    expect(summary.latest).toEqual({
      clicks: 1,
      impressions: 10,
      ctr: 0.1,
      position: 4,
    });
    expect(summary.last7Range).toEqual({
      start: '2026-11-08',
      end: '2026-11-14',
    });
    // 노출 수로 가중한 평균 순위: (40×10 + 10×4) / 50 = 8.8
    expect(summary.last7).toEqual({
      clicks: 3,
      impressions: 50,
      ctr: 0.06,
      position: 8.8,
    });
    // 11/01 ~ 11/07
    expect(summary.prev7.impressions).toBe(100);
  });

  it('노출이 없으면 순위는 없음(null), CTR 은 0', () => {
    const summary = summarizeSearchDays([day('2026-11-14', 0, 0)]);

    expect(summary.latest).toEqual({
      clicks: 0,
      impressions: 0,
      ctr: 0,
      position: null,
    });
  });

  it('데이터가 없으면 최근 날짜도 없음', () => {
    expect(summarizeSearchDays([]).latestDate).toBeNull();
  });
});

describe('google-auth', () => {
  it('환경 변수에 \\n 글자로 들어온 줄바꿈을 실제 줄바꿈으로 바꾼다', () => {
    expect(
      normalizePrivateKey(
        '-----BEGIN PRIVATE KEY-----\\nABC\\n-----END PRIVATE KEY-----\\n',
      ),
    ).toBe('-----BEGIN PRIVATE KEY-----\nABC\n-----END PRIVATE KEY-----');
  });

  it('서비스 계정 JSON 전체가 들어오면 private_key 값을 꺼낸다', () => {
    expect(
      readServiceAccountPrivateKey(
        JSON.stringify({
          type: 'service_account',
          private_key:
            '-----BEGIN PRIVATE KEY-----\nABC\n-----END PRIVATE KEY-----\n',
        }),
      ),
    ).toBe('-----BEGIN PRIVATE KEY-----\nABC\n-----END PRIVATE KEY-----\n');
  });

  it('private_key 값만 들어오면 그대로 쓴다', () => {
    expect(
      readServiceAccountPrivateKey('  -----BEGIN PRIVATE KEY-----\\nABC'),
    ).toBe('  -----BEGIN PRIVATE KEY-----\\nABC');
  });

  it('JSON 이 깨져 있으면 입력값을 담지 않은 오류를 던진다 (로그에 키가 남지 않게)', () => {
    expect(() =>
      readServiceAccountPrivateKey('{"private_key": "SECRET'),
    ).toThrow(/^서비스 계정 JSON 을 읽을 수 없습니다\.$/);
  });

  it('JSON 인데 private_key 가 없으면 오류', () => {
    expect(() =>
      readServiceAccountPrivateKey('{"type":"service_account"}'),
    ).toThrow();
  });

  it('서비스 계정 JWT 를 RS256 으로 서명하고 1시간짜리 토큰을 요청한다', () => {
    const { privateKey, publicKey } = generateKeyPairSync('rsa', {
      modulusLength: 2048,
    });
    const pem = privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();

    const assertion = buildServiceAccountAssertion({
      clientEmail: 'reporter@example.iam.gserviceaccount.com',
      privateKey: pem,
      scopes: ['scope-a', 'scope-b'],
      now: NOW,
    });

    const [header, payload, signature] = assertion.split('.');
    const decode = (part: string) =>
      JSON.parse(Buffer.from(part, 'base64url').toString('utf8'));

    expect(decode(header)).toEqual({ alg: 'RS256', typ: 'JWT' });

    const iat = Math.floor(NOW.getTime() / 1000);
    expect(decode(payload)).toEqual({
      iss: 'reporter@example.iam.gserviceaccount.com',
      scope: 'scope-a scope-b',
      aud: 'https://oauth2.googleapis.com/token',
      iat,
      exp: iat + 3600,
    });

    const verifier = createVerify('RSA-SHA256');
    verifier.update(`${header}.${payload}`);
    expect(
      verifier.verify(publicKey, Buffer.from(signature, 'base64url')),
    ).toBe(true);
  });
});

describe('sns', () => {
  const TOPIC = 'arn:aws:sns:ap-northeast-2:123456789012:comdraft-daily-report';

  it('토픽 ARN 에서 리전을 읽는다', () => {
    expect(parseSnsRegion(TOPIC)).toBe('ap-northeast-2');
  });

  it('SNS 토픽 ARN 이 아니면 오류', () => {
    expect(() => parseSnsRegion('arn:aws:sqs:ap-northeast-2:1:q')).toThrow();
  });

  it('Publish 요청 본문을 폼 형식으로 만든다', () => {
    const body = new URLSearchParams(
      buildSnsPublishBody({
        topicArn: TOPIC,
        subject: 'Hello',
        message: '한글 본문',
      }),
    );

    expect(body.get('Action')).toBe('Publish');
    expect(body.get('Version')).toBe('2010-03-31');
    expect(body.get('TopicArn')).toBe(TOPIC);
    expect(body.get('Subject')).toBe('Hello');
    expect(body.get('Message')).toBe('한글 본문');
  });
});

describe('summarizeFirewallEvents', () => {
  const event = (
    ip: string,
    count: number,
    ruleName: string | null,
    actionType = 'rate_limit',
  ) => ({
    action: 'log',
    action_type: actionType,
    count,
    public_ip: ip,
    ruleName,
  });

  it('IP 별로 건수를 더하고 걸린 규칙을 모아 많은 순으로 자른다', () => {
    const top = summarizeFirewallEvents(
      [
        event('1.1.1.1', 10, 'Page rate limit (log)'),
        event('2.2.2.2', 30, null, 'bot_protection'),
        event('1.1.1.1', 25, 'Page rate limit (log)'),
        event('1.1.1.1', 1, null, 'bot_protection'),
        event('3.3.3.3', 5, 'Page rate limit (log)'),
      ],
      2,
    );

    expect(top).toEqual([
      {
        ip: '1.1.1.1',
        count: 36,
        rules: ['Page rate limit (log)', 'bot_protection'],
      },
      { ip: '2.2.2.2', count: 30, rules: ['bot_protection'] },
    ]);
  });
});

describe('fetchFirewallSummary', () => {
  const range = {
    start: new Date('2026-11-15T15:00:00.000Z'),
    end: new Date('2026-11-22T15:00:00.000Z'),
  };

  it('조회 주소에 프로젝트와 밀리초 시각 범위를 담는다', () => {
    const url = new URL(
      buildFirewallEventsUrl('/v1/security/firewall/events/summary', range),
    );

    expect(url.origin).toBe('https://api.vercel.com');
    expect(url.searchParams.get('projectId')).toMatch(/^prj_/);
    expect(url.searchParams.get('startTimestamp')).toBe(
      String(range.start.getTime()),
    );
    expect(url.searchParams.get('endTimestamp')).toBe(
      String(range.end.getTime()),
    );
  });

  it('요약과 여러 페이지의 상세를 모아 토큰은 헤더로만 보낸다', async () => {
    const calls: Array<{ url: string; auth: string | null }> = [];
    const fakeFetch = async (
      input: string | URL | Request,
      init?: RequestInit,
    ) => {
      const url = String(input);
      calls.push({
        url,
        auth: new Headers(init?.headers).get('authorization'),
      });

      if (url.includes('/events/summary')) {
        return Response.json({
          total: 40,
          blockingIps: 0,
          challengingIps: 0,
          other: 40,
          byAction: { log: 40 },
          byActionType: { rate_limit: 30, bot_protection: 10 },
        });
      }

      const cursor = new URL(url).searchParams.get('cursor');
      return Response.json(
        cursor
          ? {
              actions: [
                {
                  action: 'log',
                  action_type: 'bot_protection',
                  count: 10,
                  public_ip: '2.2.2.2',
                  ruleName: null,
                },
              ],
              pagination: { hasMore: false, next: null },
            }
          : {
              actions: [
                {
                  action: 'log',
                  action_type: 'rate_limit',
                  count: 30,
                  public_ip: '1.1.1.1',
                  ruleName: 'Page rate limit (log)',
                },
              ],
              pagination: { hasMore: true, next: 'page-2' },
            },
      );
    };

    const summary = await fetchFirewallSummary(
      'test-token',
      range,
      fakeFetch as typeof fetch,
    );

    expect(summary).toEqual({
      total: 40,
      byActionType: { rate_limit: 30, bot_protection: 10 },
      topIps: [
        { ip: '1.1.1.1', count: 30, rules: ['Page rate limit (log)'] },
        { ip: '2.2.2.2', count: 10, rules: ['bot_protection'] },
      ],
      truncated: false,
    });
    expect(calls).toHaveLength(3);
    expect(calls.every((call) => call.auth === 'Bearer test-token')).toBe(true);
    expect(calls.some((call) => call.url.includes('test-token'))).toBe(false);
  });

  it('응답이 실패면 상태 코드만 담은 오류를 낸다', async () => {
    const fakeFetch = async () => new Response('nope', { status: 403 });

    await expect(
      fetchFirewallSummary('secret-token', range, fakeFetch as typeof fetch),
    ).rejects.toThrow(/403/);
    await expect(
      fetchFirewallSummary('secret-token', range, fakeFetch as typeof fetch),
    ).rejects.not.toThrow(/secret-token/);
  });
});

describe('buildWeeklyReport', () => {
  const period = getReportPeriod(NOW);

  const traffic = {
    last7: { activeUsers: 115, sessions: 120, pageViews: 300 },
    prev7: { activeUsers: 100, sessions: 100, pageViews: 250 },
    topPages: [
      { label: '/ko', value: 18 },
      { label: '/ko/posts', value: 9 },
    ],
    topSources: [{ label: 'google', value: 10 }],
  };

  const search = {
    latestDate: '2026-11-20',
    latest: { clicks: 0, impressions: 0, ctr: 0, position: null },
    last7Range: { start: '2026-11-14', end: '2026-11-20' },
    last7: { clicks: 1, impressions: 3, ctr: 1 / 3, position: 12.34 },
    prev7: { clicks: 0, impressions: 0, ctr: 0, position: null },
    topQueries: [{ label: 'comdraft', value: 3 }],
  };

  const service = {
    last7: {
      newUsers: 2,
      generations: 5,
      completedGenerations: 4,
      failedGenerations: 1,
      publishedPosts: 1,
    },
    prev7: {
      newUsers: 1,
      generations: 7,
      completedGenerations: 7,
      failedGenerations: 0,
      publishedPosts: 1,
    },
  };

  const firewall = {
    total: 40,
    byActionType: { rate_limit: 30, bot_protection: 10 },
    topIps: [
      { ip: '1.1.1.1', count: 30, rules: ['Page rate limit (log)'] },
      { ip: '2.2.2.2', count: 10, rules: ['bot_protection'] },
    ],
    truncated: false,
  };

  const input = { period, traffic, search, service, firewall };

  it('제목은 ASCII 로 지난주 기간을 담는다 (SNS 이메일 제목 제약)', () => {
    const { subject } = buildWeeklyReport(input);

    expect(subject).toBe('[comdraft] Weekly report 2026-11-16~2026-11-22');
    expect(/^[\x20-\x7e]+$/.test(subject)).toBe(true);
  });

  it('방문·검색·서비스를 지난주와 그 전 주로 비교해 적는다', () => {
    const { message } = buildWeeklyReport(input);

    expect(message).toContain(
      '[comdraft] 주간 현황 · 11/16(월)~11/22(일) · 괄호는 그 전 주 대비',
    );
    expect(message).toContain('■ 방문 (GA4)');
    expect(message).toContain(
      '사용자 115 (+15%) · 세션 120 (+20%) · 페이지뷰 300 (+20%)',
    );
    expect(message).toContain('인기 페이지: /ko 18 · /ko/posts 9');
    expect(message).toContain('유입 경로: google 10');

    expect(message).toContain(
      '■ 검색 (Search Console · 확정된 최근 7일 11/14~11/20)',
    );
    expect(message).toContain(
      '클릭 1 (신규) · 노출 3 (신규) · CTR 33.3% · 평균 순위 12.3',
    );
    expect(message).toContain('인기 검색어(노출): comdraft 3');

    expect(message).toContain('■ 서비스 (운영 DB)');
    expect(message).toContain(
      '신규 가입 2 (+1) · AI 작성 요청 5 (-2) (완료 4 · 실패 1) · 새 게시글 1 (±0)',
    );
  });

  it('방화벽이 처리한 건수와 많이 걸린 IP 를 적는다', () => {
    const { message } = buildWeeklyReport(input);

    expect(message).toContain('■ 방화벽 (Vercel)');
    expect(message).toContain('처리 40건 · 요청 수 제한 30 · 봇 차단 10');
    expect(message).toContain(
      '많이 걸린 IP: 1.1.1.1 30건 (Page rate limit (log)) · 2.2.2.2 10건 (봇 차단)',
    );
  });

  it('방화벽 기록이 없으면 0건, 토큰이 없으면 설정 안내를 적는다', () => {
    expect(
      buildWeeklyReport({
        ...input,
        firewall: { total: 0, byActionType: {}, topIps: [], truncated: false },
      }).message,
    ).toContain('■ 방화벽 (Vercel)\n처리 0건');
    expect(
      buildWeeklyReport({ ...input, firewall: 'not_configured' }).message,
    ).toContain('■ 방화벽 (Vercel)\n설정 없음 (VERCEL_REPORT_TOKEN)');
  });

  it('상세가 너무 많아 다 받지 못하면 IP 순위가 일부라고 적는다', () => {
    const { message } = buildWeeklyReport({
      ...input,
      firewall: { ...firewall, truncated: true },
    });

    expect(message).toContain('(상세 일부만 집계)');
  });

  it('조회에 실패한 항목은 조회 실패로 적고 나머지는 그대로 보낸다', () => {
    const { message } = buildWeeklyReport({
      ...input,
      traffic: null,
      service: null,
      firewall: null,
    });

    expect(message).toContain('■ 방문 (GA4)\n조회 실패');
    expect(message).toContain('■ 서비스 (운영 DB)\n조회 실패');
    expect(message).toContain('■ 방화벽 (Vercel)\n조회 실패');
    expect(message).toContain(
      '■ 검색 (Search Console · 확정된 최근 7일 11/14~11/20)',
    );
  });

  it('순위 목록이 비면 아직 없음, 검색 데이터가 없으면 안내 문구', () => {
    const { message } = buildWeeklyReport({
      ...input,
      traffic: { ...traffic, topPages: [], topSources: [] },
      search: { ...search, latestDate: null, topQueries: [] },
    });

    expect(message).toContain('인기 페이지: 아직 없음');
    expect(message).toContain(
      '■ 검색 (Search Console)\n아직 검색 데이터가 없습니다',
    );
  });
});
