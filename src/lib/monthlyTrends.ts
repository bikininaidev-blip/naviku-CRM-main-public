// src/lib/analytics/monthlyTrends.ts
import dayjs from "dayjs";

export interface MonthlyTrendData {
  month: string;
  deals: number;
  value: number;
  activities: number;
  conversion: number;
}

export function buildMonthlyTrends(
  opportunities: { created_at: string }[],
  projects: { created_at: string; po_amount: number | null }[]
): MonthlyTrendData[] {
  const monthlyMap = new Map<string, MonthlyTrendData>();

  // last 12 months
  for (let i = 11; i >= 0; i--) {
    const key = dayjs().subtract(i, "month").format("YYYY-MM");
    monthlyMap.set(key, {
      month: dayjs(key).format("MMM"),
      deals: 0,
      value: 0,
      activities: 0,
      conversion: 0
    });
  }

  opportunities.forEach(o => {
    const key = dayjs(o.created_at).format("YYYY-MM");
    if (monthlyMap.has(key)) {
      monthlyMap.get(key)!.activities += 1;
    }
  });

  projects.forEach(p => {
    const key = dayjs(p.created_at).format("YYYY-MM");
    if (monthlyMap.has(key)) {
      monthlyMap.get(key)!.deals += 1;
      monthlyMap.get(key)!.value += Number(p.po_amount || 0);
    }
  });

  monthlyMap.forEach(m => {
    m.conversion =
      m.activities > 0 ? Math.round((m.deals / m.activities) * 100) : 0;
  });

  return Array.from(monthlyMap.values());
}
