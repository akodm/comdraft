/**
 * 주간 현황 보고의 날짜 계산 (모두 한국 시간 기준, 서머타임 없음)
 * - 매주 월요일 아침 실행해서 어제까지 7일(지난주 월~일)과 그 전 7일을 비교
 */

const KST_OFFSET_MS = 9 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;

// YYYY-MM-DD 기간 (양 끝 포함)
export interface DateRange {
  start: string;
  end: string;
}

// UTC 시각 범위 [start, end) (DB·방화벽 기록 조회용)
export interface TimeRange {
  start: Date;
  end: Date;
}

export interface ReportPeriod {
  // 보고하는 날 (실행 시각의 한국 날짜)
  reportDate: string;
  // 어제까지 7일 (월요일 실행이면 지난주 월~일)
  last7: DateRange;
  // 그 전 7일
  prev7: DateRange;
  last7Range: TimeRange;
  prev7Range: TimeRange;
}

const toDateString = (date: Date) => date.toISOString().slice(0, 10);

// YYYY-MM-DD 에 날짜 더하기
export const addDays = (date: string, days: number) =>
  toDateString(new Date(Date.parse(`${date}T00:00:00Z`) + days * DAY_MS));

export const getReportPeriod = (now: Date): ReportPeriod => {
  const reportDate = toDateString(new Date(now.getTime() + KST_OFFSET_MS));

  // 한국 날짜 0시 = 그 날짜 UTC 0시 - 9시간
  const kstMidnight = (date: string) =>
    new Date(Date.parse(`${date}T00:00:00Z`) - KST_OFFSET_MS);

  return {
    reportDate,
    last7: { start: addDays(reportDate, -7), end: addDays(reportDate, -1) },
    prev7: { start: addDays(reportDate, -14), end: addDays(reportDate, -8) },
    last7Range: {
      start: kstMidnight(addDays(reportDate, -7)),
      end: kstMidnight(reportDate),
    },
    prev7Range: {
      start: kstMidnight(addDays(reportDate, -14)),
      end: kstMidnight(addDays(reportDate, -7)),
    },
  };
};
