import type { FirewallSummary } from '@/lib/report/firewall';
import type { RankItem, TrafficSummary, TrafficTotals } from '@/lib/report/ga4';
import type { DateRange, ReportPeriod } from '@/lib/report/period';
import type { SearchSummary, SearchTotals } from '@/lib/report/search-console';

/**
 * 주간 현황 보고 본문 (SNS 이메일, 일반 텍스트)
 * - 방문(GA4)·검색(Search Console)·서비스(운영 DB)·방화벽(Vercel) 순서, 숫자 뒤 괄호는 그 전 주 대비
 * - 조회에 실패한 항목은 "조회 실패"로 적고 나머지는 그대로 보냄
 */

// 운영 DB 의 한 주 서비스 지표
export interface ServiceStats {
  newUsers: number;
  generations: number;
  completedGenerations: number;
  failedGenerations: number;
  publishedPosts: number;
}

export interface WeeklyServiceStats {
  last7: ServiceStats;
  prev7: ServiceStats;
}

export interface WeeklyReportInput {
  period: ReportPeriod;
  traffic: TrafficSummary | null;
  search: SearchSummary | null;
  service: WeeklyServiceStats | null;
  // null 은 조회 실패, not_configured 는 토큰(VERCEL_REPORT_TOKEN)이 없음
  firewall: FirewallSummary | 'not_configured' | null;
}

const WEEKDAYS = ['일', '월', '화', '수', '목', '금', '토'];
const FAILED = '조회 실패';
const EMPTY_RANKING = '아직 없음';

// 2026-11-16 → 11/16
const shortDate = (date: string) => `${date.slice(5, 7)}/${date.slice(8, 10)}`;
const shortRange = ({ start, end }: DateRange) =>
  `${shortDate(start)}~${shortDate(end)}`;
const weekday = (date: string) =>
  WEEKDAYS[new Date(`${date}T00:00:00Z`).getUTCDay()];

// 그 전 주 대비 차이 (+1, -3, ±0)
const diff = (current: number, previous: number) => {
  const value = current - previous;
  return value === 0 ? '±0' : `${value > 0 ? '+' : ''}${value}`;
};

// 지난 7일 대비 증감률 (이전이 0 이면 비율을 낼 수 없어 신규)
const change = (current: number, previous: number) => {
  if (previous === 0) {
    return current === 0 ? '±0%' : '신규';
  }

  const percent = Math.round(((current - previous) / previous) * 100);
  return percent === 0 ? '±0%' : `${percent > 0 ? '+' : ''}${percent}%`;
};

const ranking = (items: RankItem[]) =>
  items.length
    ? items.map(({ label, value }) => `${label} ${value}`).join(' · ')
    : EMPTY_RANKING;

const percent = (ratio: number) => `${(ratio * 100).toFixed(1)}%`;
const position = (value: number | null) =>
  value === null ? '-' : value.toFixed(1);

const section = (title: string, lines: string[]) =>
  [`■ ${title}`, ...lines].join('\n');

const trafficTotalsLine = (current: TrafficTotals, previous: TrafficTotals) =>
  [
    `사용자 ${current.activeUsers} (${change(current.activeUsers, previous.activeUsers)})`,
    `세션 ${current.sessions} (${change(current.sessions, previous.sessions)})`,
    `페이지뷰 ${current.pageViews} (${change(current.pageViews, previous.pageViews)})`,
  ].join(' · ');

const trafficSection = (traffic: TrafficSummary | null) => {
  if (!traffic) {
    return section('방문 (GA4)', [FAILED]);
  }

  return section('방문 (GA4)', [
    trafficTotalsLine(traffic.last7, traffic.prev7),
    `인기 페이지: ${ranking(traffic.topPages)}`,
    `유입 경로: ${ranking(traffic.topSources)}`,
  ]);
};

const searchTotalsLine = (current: SearchTotals, previous?: SearchTotals) =>
  [
    `클릭 ${current.clicks}${previous ? ` (${change(current.clicks, previous.clicks)})` : ''}`,
    `노출 ${current.impressions}${previous ? ` (${change(current.impressions, previous.impressions)})` : ''}`,
    `CTR ${percent(current.ctr)}`,
    `평균 순위 ${position(current.position)}`,
  ].join(' · ');

const searchSection = (search: SearchSummary | null) => {
  if (!search) {
    return section('검색 (Search Console)', [FAILED]);
  }

  if (!search.latestDate || !search.last7Range) {
    return section('검색 (Search Console)', ['아직 검색 데이터가 없습니다']);
  }

  return section(
    `검색 (Search Console · 확정된 최근 7일 ${shortRange(search.last7Range)})`,
    [
      searchTotalsLine(search.last7, search.prev7),
      `인기 검색어(노출): ${ranking(search.topQueries)}`,
    ],
  );
};

const serviceSection = (service: WeeklyServiceStats | null) => {
  if (!service) {
    return section('서비스 (운영 DB)', [FAILED]);
  }

  const { last7: current, prev7: previous } = service;

  return section('서비스 (운영 DB)', [
    [
      `신규 가입 ${current.newUsers} (${diff(current.newUsers, previous.newUsers)})`,
      `AI 작성 요청 ${current.generations} (${diff(current.generations, previous.generations)}) (완료 ${current.completedGenerations} · 실패 ${current.failedGenerations})`,
      `새 게시글 ${current.publishedPosts} (${diff(current.publishedPosts, previous.publishedPosts)})`,
    ].join(' · '),
  ]);
};

// 방화벽 동작 종류 (Vercel API 값 → 보고서 표기, 모르는 값은 그대로)
const FIREWALL_ACTION_LABELS: Record<string, string> = {
  rate_limit: '요청 수 제한',
  bot_protection: '봇 차단',
  ai_bots: 'AI 크롤러',
  custom_rule: '맞춤 규칙',
  owasp: '공격 패턴',
  ip_block: 'IP 차단',
  attack_mode: '공격 대응 모드',
};

const firewallLabel = (value: string) => FIREWALL_ACTION_LABELS[value] ?? value;

const firewallSection = (firewall: WeeklyReportInput['firewall']) => {
  const title = '방화벽 (Vercel)';

  if (firewall === 'not_configured') {
    return section(title, ['설정 없음 (VERCEL_REPORT_TOKEN)']);
  }

  if (!firewall) {
    return section(title, [FAILED]);
  }

  const byType = Object.entries(firewall.byActionType)
    .filter(([, count]) => count > 0)
    .sort(([, a], [, b]) => b - a)
    .map(([type, count]) => `${firewallLabel(type)} ${count}`);

  if (firewall.total === 0) {
    return section(title, ['처리 0건']);
  }

  const topIps = firewall.topIps
    .map(
      ({ ip, count, rules }) =>
        `${ip} ${count}건 (${rules.map(firewallLabel).join(', ')})`,
    )
    .join(' · ');

  return section(title, [
    [`처리 ${firewall.total}건`, ...byType].join(' · '),
    `많이 걸린 IP: ${topIps || EMPTY_RANKING}${firewall.truncated ? ' (상세 일부만 집계)' : ''}`,
  ]);
};

export const buildWeeklyReport = ({
  period,
  traffic,
  search,
  service,
  firewall,
}: WeeklyReportInput) => ({
  // SNS 이메일 제목은 100자 미만·줄바꿈 없이, 메일 앱 호환을 위해 ASCII 로만 씀
  subject: `[comdraft] Weekly report ${period.last7.start}~${period.last7.end}`,
  message: [
    `[comdraft] 주간 현황 · ${shortDate(period.last7.start)}(${weekday(period.last7.start)})~${shortDate(period.last7.end)}(${weekday(period.last7.end)}) · 괄호는 그 전 주 대비`,
    trafficSection(traffic),
    searchSection(search),
    serviceSection(service),
    firewallSection(firewall),
  ].join('\n\n'),
});
