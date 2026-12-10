import type { TimeRange } from '@/lib/report/period';

/**
 * Vercel 방화벽이 처리한 요청 요약 (comdraft 프로젝트, 주간 현황 보고용)
 * - 동작 종류별 합계는 요약 API 한 번, 많이 걸린 IP 는 상세 API 를 몇 페이지까지 받아 IP 별로 더함
 * - 토큰은 Authorization 헤더로만 보내고, 실패 오류에는 상태 코드만 남김
 */

// comdraft Vercel 프로젝트·팀 (비밀값 아님, 토큰이 이 프로젝트 하나로 제한돼 있어도 그대로 둠)
export const COMDRAFT_VERCEL_PROJECT_ID = 'prj_kenQm8ldLg1VbqmpBHBtGjktZJTr';
export const COMDRAFT_VERCEL_TEAM_ID = 'team_wyUtbd2UbUCXHIehTU5xtodX';

const VERCEL_API = 'https://api.vercel.com';
const EVENTS_PATH = '/v1/security/firewall/events';
const SUMMARY_PATH = '/v1/security/firewall/events/summary';
const EVENTS_PAGE_LIMIT = 100;
const MAX_EVENT_PAGES = 5;
const TOP_IP_LIMIT = 5;

export interface FirewallEvent {
  action: string;
  action_type: string;
  count: number;
  public_ip: string;
  ruleName: string | null;
}

export interface FirewallIpItem {
  ip: string;
  count: number;
  // 걸린 맞춤 규칙 이름 (관리 규칙처럼 이름이 없으면 동작 종류)
  rules: string[];
}

export interface FirewallSummary {
  total: number;
  byActionType: Record<string, number>;
  topIps: FirewallIpItem[];
  // 상세가 MAX_EVENT_PAGES 를 넘어 IP 순위가 일부만 집계됐는지
  truncated: boolean;
}

interface EventsResponse {
  actions?: FirewallEvent[];
  pagination?: { hasMore?: boolean; next?: string | null };
}

interface SummaryResponse {
  total?: number;
  byActionType?: Record<string, number>;
}

export const buildFirewallEventsUrl = (
  path: string,
  range: TimeRange,
  extra: Record<string, string> = {},
) => {
  const url = new URL(path, VERCEL_API);
  url.search = new URLSearchParams({
    projectId: COMDRAFT_VERCEL_PROJECT_ID,
    teamId: COMDRAFT_VERCEL_TEAM_ID,
    startTimestamp: String(range.start.getTime()),
    endTimestamp: String(range.end.getTime()),
    ...extra,
  }).toString();
  return url.toString();
};

export const summarizeFirewallEvents = (
  events: FirewallEvent[],
  limit = TOP_IP_LIMIT,
): FirewallIpItem[] => {
  const byIp = new Map<string, { count: number; rules: Set<string> }>();

  for (const event of events) {
    const item = byIp.get(event.public_ip) ?? { count: 0, rules: new Set() };
    item.count += event.count;
    item.rules.add(event.ruleName ?? event.action_type);
    byIp.set(event.public_ip, item);
  }

  return [...byIp]
    .map(([ip, { count, rules }]) => ({ ip, count, rules: [...rules] }))
    .sort((a, b) => b.count - a.count)
    .slice(0, limit);
};

const getJson = async <T>(
  fetchImpl: typeof fetch,
  url: string,
  token: string,
): Promise<T> => {
  const response = await fetchImpl(url, {
    headers: { authorization: `Bearer ${token}` },
    cache: 'no-store',
  });

  if (!response.ok) {
    throw new Error(`Vercel 방화벽 기록 조회 실패 (${response.status})`);
  }

  return (await response.json()) as T;
};

export const fetchFirewallSummary = async (
  token: string,
  range: TimeRange,
  fetchImpl: typeof fetch = fetch,
): Promise<FirewallSummary> => {
  const summary = await getJson<SummaryResponse>(
    fetchImpl,
    buildFirewallEventsUrl(SUMMARY_PATH, range),
    token,
  );

  const events: FirewallEvent[] = [];
  let cursor: string | null = null;
  let truncated = false;

  for (let page = 0; page < MAX_EVENT_PAGES; page += 1) {
    const extra: Record<string, string> = { limit: String(EVENTS_PAGE_LIMIT) };

    if (cursor) {
      extra.cursor = cursor;
    }

    const response: EventsResponse = await getJson<EventsResponse>(
      fetchImpl,
      buildFirewallEventsUrl(EVENTS_PATH, range, extra),
      token,
    );
    events.push(...(response.actions ?? []));
    cursor = response.pagination?.hasMore
      ? (response.pagination.next ?? null)
      : null;

    if (!cursor) {
      break;
    }

    truncated = page === MAX_EVENT_PAGES - 1;
  }

  return {
    total: summary.total ?? 0,
    byActionType: summary.byActionType ?? {},
    topIps: summarizeFirewallEvents(events),
    truncated,
  };
};
