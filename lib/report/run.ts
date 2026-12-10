import 'server-only';
import { fetchFirewallSummary } from '@/lib/report/firewall';
import { buildWeeklyReport } from '@/lib/report/format';
import { fetchTrafficSummary } from '@/lib/report/ga4';
import {
  fetchGoogleAccessToken,
  readServiceAccountPrivateKey,
} from '@/lib/report/google-auth';
import { getReportPeriod } from '@/lib/report/period';
import { fetchSearchSummary } from '@/lib/report/search-console';
import { fetchServiceStats } from '@/lib/report/service-stats';
import { publishToSns } from '@/lib/report/sns';
import { reportError } from '@/lib/observability/report-error';

/**
 * 주간 현황 보고 실행 (매주 월요일 아침 Vercel Schedules `weekly-report`)
 * - GA4·Search Console·운영 DB·Vercel 방화벽을 함께 조회하고, 실패한 항목만 "조회 실패"로 둔 채 SNS 로 이메일 발행
 * - 비밀 키·토큰은 로그에 남기지 않고 실패 이유(서비스·상태 코드)만 남김
 */

// 보고용 서비스 계정 (GCP 프로젝트 comdraft-514908, GA4 뷰어·Search Console 제한됨 권한, 비밀값 아님)
export const REPORT_SERVICE_ACCOUNT_EMAIL =
  'comdraft-reporter@comdraft-514908.iam.gserviceaccount.com';

const GOOGLE_SCOPES = [
  'https://www.googleapis.com/auth/analytics.readonly',
  'https://www.googleapis.com/auth/webmasters.readonly',
];

export interface WeeklyReportConfig {
  googlePrivateKey: string;
  topicArn: string;
  accessKeyId: string;
  secretAccessKey: string;
  // 방화벽 기록 조회용 Vercel 토큰 (comdraft 프로젝트로 제한, 없으면 방화벽 항목만 "설정 없음")
  vercelToken: string | null;
}

// - GOOGLE_REPORT_CREDENTIALS: 서비스 계정 JSON 전체 또는 private_key 값
// - SNS 발행은 작성 Lambda 호출과 같은 invoker 키를 씀 (GENERATION_AWS_*)
// - SNS 토픽 환경 변수 이름(DAILY_REPORT_TOPIC_ARN)은 일일 보고 시절 그대로 둠 (토픽·구독을 다시 만들지 않으려고)
export const readWeeklyReportConfig = (
  env: NodeJS.ProcessEnv = process.env,
): WeeklyReportConfig => {
  const credentials = env.GOOGLE_REPORT_CREDENTIALS;
  const topicArn = env.DAILY_REPORT_TOPIC_ARN;
  const accessKeyId = env.GENERATION_AWS_ACCESS_KEY_ID;
  const secretAccessKey = env.GENERATION_AWS_SECRET_ACCESS_KEY;

  if (!credentials || !topicArn || !accessKeyId || !secretAccessKey) {
    throw new Error(
      '주간 현황 보고 설정(GOOGLE_REPORT_CREDENTIALS, DAILY_REPORT_TOPIC_ARN, GENERATION_AWS_ACCESS_KEY_ID, GENERATION_AWS_SECRET_ACCESS_KEY)이 없습니다.',
    );
  }

  return {
    googlePrivateKey: readServiceAccountPrivateKey(credentials),
    topicArn,
    accessKeyId,
    secretAccessKey,
    vercelToken: env.VERCEL_REPORT_TOKEN?.trim() || null,
  };
};

const settled = <T>(label: string, result: PromiseSettledResult<T>) => {
  if (result.status === 'fulfilled') {
    return result.value;
  }

  console.error(
    `[weekly-report] ${label} 조회 실패:`,
    result.reason instanceof Error ? result.reason.message : result.reason,
  );
  reportError(result.reason, 'weekly-report.source', { source: label });
  return null;
};

export const runWeeklyReport = async (
  config: WeeklyReportConfig = readWeeklyReportConfig(),
  now: Date = new Date(),
) => {
  const period = getReportPeriod(now);
  const accessToken = fetchGoogleAccessToken(
    {
      clientEmail: REPORT_SERVICE_ACCOUNT_EMAIL,
      privateKey: config.googlePrivateKey,
    },
    GOOGLE_SCOPES,
  );

  const { vercelToken } = config;
  const [traffic, search, service, firewall] = await Promise.allSettled([
    accessToken.then((token) => fetchTrafficSummary(token, period)),
    accessToken.then((token) => fetchSearchSummary(token, period)),
    Promise.all([
      fetchServiceStats(period.last7Range),
      fetchServiceStats(period.prev7Range),
    ]).then(([last7, prev7]) => ({ last7, prev7 })),
    vercelToken
      ? fetchFirewallSummary(vercelToken, period.last7Range)
      : Promise.resolve('not_configured' as const),
  ]);

  const report = buildWeeklyReport({
    period,
    traffic: settled('GA4', traffic),
    search: settled('Search Console', search),
    service: settled('운영 DB', service),
    firewall: settled('Vercel 방화벽', firewall),
  });

  await publishToSns(config, report.subject, report.message);

  return {
    reportDate: period.reportDate,
    sections: {
      traffic: traffic.status,
      search: search.status,
      service: service.status,
      firewall: firewall.status,
    },
  };
};
