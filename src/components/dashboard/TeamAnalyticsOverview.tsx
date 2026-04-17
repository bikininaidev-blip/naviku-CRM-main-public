import { useState, useEffect, useMemo } from "react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import {
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ResponsiveContainer,
  LineChart,
  Line,
  PieChart,
  Pie,
  Cell,
} from "recharts";
import { BarChart3, TrendingUp, PieChart as PieChartIcon } from "lucide-react";
import { useNavigate } from "react-router-dom";
import { supabase } from "@/integrations/supabase/client";
import { useProfile } from "@/hooks/useProfile";

interface TeamAnalyticsOverviewProps {
  selectedRep: string; // "all" or manager uuid
  startDate: Date;
  endDate: Date;
}

interface SalesRepData {
  name: string;
  deals: number;
  value: number;
}

interface WeeklyActivityData {
  week: string;
  activities: number;
  calls: number;
  meetings: number;
  emails: number;
}

interface DealStatusData {
  name: string;
  value: number; // percent
  color: string;
}

function toIso(d: Date) {
  return d.toISOString();
}

// deterministic color per label (no need to store in DB)
function colorForStage(label: string, flags?: { is_won?: boolean; is_lost?: boolean }) {
  // Enforce colors
  if (flags?.is_won) return "#16a34a"; // green-600
  if (flags?.is_lost) return "#dc2626"; // red-600

  // High-contrast palette (avoid green/red)
  const palette = [
    "#2563eb", // blue-600
    "#7c3aed", // violet-600
    "#ea580c", // orange-600
    "#0ea5e9", // sky-500
    // "#f59e0b", // amber-500
    "#db2777", // pink-600
    "#14b8a6", // teal-500
    "#8b5cf6", // purple-500
    "#eab308", // yellow-500
  ];

  // Stable index per label
  let hash = 0;
  for (let i = 0; i < label.length; i++) hash = (hash * 31 + label.charCodeAt(i)) >>> 0;
  return palette[hash % palette.length];
}


// Week label: "YYYY-WW" (simple + stable)
function weekKeyUTC(date: Date) {
  const d = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
  // ISO week algorithm
  const dayNum = (d.getUTCDay() + 6) % 7; // Mon=0..Sun=6
  d.setUTCDate(d.getUTCDate() - dayNum + 3); // shift to Thursday
  const firstThursday = new Date(Date.UTC(d.getUTCFullYear(), 0, 4));
  const firstDayNum = (firstThursday.getUTCDay() + 6) % 7;
  firstThursday.setUTCDate(firstThursday.getUTCDate() - firstDayNum + 3);
  const weekNo = 1 + Math.round((d.getTime() - firstThursday.getTime()) / (7 * 24 * 3600 * 1000));
  return `${d.getUTCFullYear()}-W${String(weekNo).padStart(2, "0")}`;
}

export function TeamAnalyticsOverview({ selectedRep, startDate, endDate }: TeamAnalyticsOverviewProps) {
  const navigate = useNavigate();
  const { profile } = useProfile();

  const [salesRepData, setSalesRepData] = useState<SalesRepData[]>([]);
  const [weeklyActivityData, setWeeklyActivityData] = useState<WeeklyActivityData[]>([]);
  const [dealStatusData, setDealStatusData] = useState<DealStatusData[]>([]);

  const range = useMemo(() => {
    // treat endDate as exclusive boundary to match your quarter/month helpers
    const startISO = toIso(startDate);
    const endISO = toIso(endDate);
    return { startISO, endISO };
  }, [startDate, endDate]);

  useEffect(() => {
    const run = async () => {
      const currentUserId = profile?.user_id;
      if (!currentUserId) return;

      // 1) Decide hierarchy root based on selected manager
      const rootId = selectedRep === "all" ? currentUserId : selectedRep;

      // 2) Collect all visible user_ids under root (multi-level)
      const visibleUserIds = await getAllDescendants(rootId);

      // Include the root itself (so selecting a manager includes that manager’s own deals/activities)
      const scopeUserIds = Array.from(new Set([rootId, ...visibleUserIds]));

      // 3) Load names for reps (company_structure)
      const userNameMap = await getUserNameMap(scopeUserIds);

      // 4) Deals per rep (opportunities by owner_id, created_at in range)
      const opps = await getOpportunities(scopeUserIds, range.startISO, range.endISO);

      const repAgg = new Map<string, { deals: number; value: number }>();
      for (const o of opps) {
        const ownerId = o.owner_id as string;
        const amt = Number(o.amount ?? 0);
        const prev = repAgg.get(ownerId) ?? { deals: 0, value: 0 };
        repAgg.set(ownerId, { deals: prev.deals + 1, value: prev.value + amt });
      }

      const repRows: SalesRepData[] = Array.from(repAgg.entries())
        .map(([userId, a]) => ({
          name: userNameMap.get(userId) ?? "(No name)",
          deals: a.deals,
          value: a.value,
        }))
        .sort((a, b) => b.deals - a.deals);

      setSalesRepData(repRows);

      // 5) Deal status distribution using pipeline_stages.name via opportunities.stage_id
      const stageIds = Array.from(
        new Set(opps.map((o) => o.stage_id).filter(Boolean) as string[])
      );

      const stageInfoMap = await getStageInfoMap(stageIds);

      const stageCounts = new Map<string, { count: number; flags?: { is_won?: boolean; is_lost?: boolean } }>();

      for (const o of opps) {
        const sid = o.stage_id as string | null;

        if (!sid) {
          const prev = stageCounts.get("Unstaged") ?? { count: 0 };
          stageCounts.set("Unstaged", { count: prev.count + 1 });
          continue;
        }

        const info = stageInfoMap.get(sid);
        const label = info?.name ?? "Unknown Stage";
        const prev = stageCounts.get(label) ?? { count: 0, flags: { is_won: info?.is_won, is_lost: info?.is_lost } };

        // keep flags stable (won/lost)
        stageCounts.set(label, {
          count: prev.count + 1,
          flags: prev.flags ?? { is_won: info?.is_won, is_lost: info?.is_lost },
        });
      }

      const totalOpps = opps.length || 1;

      const statusRows: DealStatusData[] = Array.from(stageCounts.entries())
        .map(([name, obj]) => ({
          name,
          value: Math.round((obj.count / totalOpps) * 100),
          color: colorForStage(name, obj.flags),
        }))
        .sort((a, b) => b.value - a.value);

      setDealStatusData(statusRows);

      // 6) Weekly activity trend
      // Priority rule:
      // - If scheduled_at exists, filter by scheduled_at
      // - Else filter by due_at
      const activities = await getActivitiesWithPriorityDate(scopeUserIds, range.startISO, range.endISO);

      const weekly = new Map<
        string,
        { activities: number; calls: number; meetings: number; emails: number }
      >();

      for (const a of activities) {
        const eventDate = a.scheduled_at ? new Date(a.scheduled_at) : new Date(a.due_at);
        const wk = weekKeyUTC(eventDate);

        const prev = weekly.get(wk) ?? { activities: 0, calls: 0, meetings: 0, emails: 0 };
        const t = (a.activity_type ?? "").toLowerCase();

        const next = { ...prev, activities: prev.activities + 1 };
        if (t.includes("call")) next.calls += 1;
        else if (t.includes("meet")) next.meetings += 1;
        else if (t.includes("email")) next.emails += 1;

        weekly.set(wk, next);
      }

      const weeklyRows: WeeklyActivityData[] = Array.from(weekly.entries())
        .sort(([a], [b]) => (a < b ? -1 : 1))
        .map(([week, v]) => ({ week, ...v }));

      setWeeklyActivityData(weeklyRows);
    };

    run().catch((e) => {
      console.error("TeamAnalyticsOverview load error:", e);
      setSalesRepData([]);
      setWeeklyActivityData([]);
      setDealStatusData([]);
    });
  }, [profile?.user_id, selectedRep, range.startISO, range.endISO]);

  async function getAllDescendants(rootId: string): Promise<string[]> {
    const collected = new Set<string>();
    let frontier = [rootId];

    // BFS down the hierarchy
    while (frontier.length) {
      const { data, error } = await supabase
        .from("company_hierarchy")
        .select("user_id, manager_id")
        .in("manager_id", frontier);

      if (error) throw error;

      const next: string[] = [];
      for (const row of data ?? []) {
        const uid = row.user_id as string;
        if (!collected.has(uid)) {
          collected.add(uid);
          next.push(uid);
        }
      }
      frontier = next;
    }

    return Array.from(collected);
  }

  async function getUserNameMap(userIds: string[]) {
    if (userIds.length === 0) return new Map<string, string>();

    const { data, error } = await supabase
      .from("company_structure")
      .select("user_id, full_name")
      .in("user_id", userIds);

    if (error) throw error;

    const map = new Map<string, string>();
    for (const u of data ?? []) map.set(u.user_id as string, (u.full_name as string) ?? "(No name)");
    return map;
  }

  async function getOpportunities(userIds: string[], startISO: string, endISO: string) {
    if (userIds.length === 0) return [];

    const { data, error } = await supabase
      .from("opportunities")
      .select("id, owner_id, amount, stage_id, created_at")
      .in("owner_id", userIds)
      .gte("created_at", startISO)
      .lt("created_at", endISO);

    if (error) throw error;
    return data ?? [];
  }

  async function getStageInfoMap(stageIds: string[]) {
    const map = new Map<string, { name: string; is_won: boolean; is_lost: boolean }>();
    if (stageIds.length === 0) return map;

    const { data, error } = await supabase
      .from("pipeline_stages")
      .select("id, name, is_won, is_lost")
      .in("id", stageIds);

    if (error) throw error;

    for (const s of data ?? []) {
      map.set(s.id as string, {
        name: (s.name as string) ?? "Unknown Stage",
        is_won: Boolean(s.is_won),
        is_lost: Boolean(s.is_lost),
      });
    }
    return map;
  }


  async function getActivitiesWithPriorityDate(userIds: string[], startISO: string, endISO: string) {
    if (userIds.length === 0) return [];

    // Query A: scheduled_at in range (scheduled_at NOT NULL)
    const qA = supabase
      .from("sales_activities")
      .select("id, activity_type, scheduled_at, due_at, created_by")
      .in("created_by", userIds)
      .not("scheduled_at", "is", null)
      .gte("scheduled_at", startISO)
      .lt("scheduled_at", endISO);

    // Query B: scheduled_at IS NULL AND due_at in range
    const qB = supabase
      .from("sales_activities")
      .select("id, activity_type, scheduled_at, due_at, created_by")
      .in("created_by", userIds)
      .is("scheduled_at", null)
      .not("due_at", "is", null)
      .gte("due_at", startISO)
      .lt("due_at", endISO);

    const [a, b] = await Promise.all([qA, qB]);

    if (a.error) throw a.error;
    if (b.error) throw b.error;

    return [...(a.data ?? []), ...(b.data ?? [])];
  }

  const formatCurrency = (value: number) => {
    return new Intl.NumberFormat("en-US", {
      style: "currency",
      currency: "USD",
      minimumFractionDigits: 0,
      maximumFractionDigits: 0,
    }).format(value);
  };

  const CustomTooltip = ({ active, payload, label }: any) => {
    if (active && payload && payload.length) {
      return (
        <div className="bg-popover border rounded-lg p-3 shadow-lg">
          <p className="font-medium">{label}</p>
          {payload.map((entry: any, index: number) => (
            <p key={index} className="text-sm" style={{ color: entry.color }}>
              {entry.name}: {entry.dataKey === "value" ? formatCurrency(entry.value) : entry.value}
            </p>
          ))}
        </div>
      );
    }
    return null;
  };

  return (
    <div className="space-y-6">
      {/* Analytics Header */}
      <div className="flex items-center justify-between">
        <h3 className="text-lg font-semibold text-foreground">Analytics Overview</h3>
        <Button variant="outline" size="sm" onClick={() => navigate("/analytics")} className="gap-2">
          <BarChart3 className="h-4 w-4" />
          View Detailed Analytics
        </Button>
      </div>

      {/* Charts Grid */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* Deals per Sales Rep - Bar Chart */}
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-base">
              <BarChart3 className="h-4 w-4 text-primary" />
              Deals per Sales Rep
            </CardTitle>
            <CardDescription>Deal count and value by team member</CardDescription>
          </CardHeader>
          <CardContent>
            <div className="h-[250px]">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={salesRepData} margin={{ top: 20, right: 30, left: 20, bottom: 5 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="hsl(var(--border))" />
                  <XAxis
                    dataKey="name"
                    stroke="hsl(var(--muted-foreground))"
                    fontSize={12}
                    tick={{ fill: "hsl(var(--muted-foreground))" }}
                  />
                  <YAxis
                    stroke="hsl(var(--muted-foreground))"
                    fontSize={12}
                    tick={{ fill: "hsl(var(--muted-foreground))" }}
                  />
                  <Tooltip content={<CustomTooltip />} />
                  <Bar dataKey="deals" fill="hsl(var(--primary))" radius={[4, 4, 0, 0]} name="Deals" />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </CardContent>
        </Card>

        {/* Deal Status Distribution - Pie Chart */}
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-base">
              <PieChartIcon className="h-4 w-4 text-primary" />
              Deal Status Distribution
            </CardTitle>
            <CardDescription>Pipeline stage breakdown</CardDescription>
          </CardHeader>
          <CardContent>
            <div className="h-[250px]">
              <ResponsiveContainer width="100%" height="100%">
                <PieChart>
                  <Pie
                    data={dealStatusData}
                    cx="50%"
                    cy="50%"
                    innerRadius={60}
                    outerRadius={100}
                    paddingAngle={5}
                    dataKey="value"
                  >
                    {dealStatusData.map((entry, index) => (
                      <Cell key={`cell-${index}`} fill={entry.color} />
                    ))}
                  </Pie>
                  <Tooltip
                    formatter={(value: number) => [`${value}%`, "Percentage"]}
                    contentStyle={{
                      backgroundColor: "hsl(var(--popover))",
                      border: "1px solid hsl(var(--border))",
                      borderRadius: "8px",
                    }}
                  />
                </PieChart>
              </ResponsiveContainer>
            </div>

            {/* Legend */}
            <div className="flex justify-center gap-6 mt-4 flex-wrap">
              {dealStatusData.map((entry, index) => (
                <div key={index} className="flex items-center gap-2">
                  <div className="w-3 h-3 rounded-full" style={{ backgroundColor: entry.color }} />
                  <span className="text-sm text-muted-foreground">
                    {entry.name} ({entry.value}%)
                  </span>
                </div>
              ))}
            </div>
          </CardContent>
        </Card>
      </div>

      {/* Weekly Activity Trend - Line Chart */}
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-base">
            <TrendingUp className="h-4 w-4 text-primary" />
            Weekly Activity Trend
          </CardTitle>
          <CardDescription>Sales activities breakdown by week and type</CardDescription>
        </CardHeader>
        <CardContent>
          <div className="h-[300px]">
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={weeklyActivityData} margin={{ top: 20, right: 30, left: 20, bottom: 5 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="hsl(var(--border))" />
                <XAxis
                  dataKey="week"
                  stroke="hsl(var(--muted-foreground))"
                  fontSize={12}
                  tick={{ fill: "hsl(var(--muted-foreground))" }}
                />
                <YAxis
                  stroke="hsl(var(--muted-foreground))"
                  fontSize={12}
                  tick={{ fill: "hsl(var(--muted-foreground))" }}
                />
                <Tooltip content={<CustomTooltip />} />
                <Line
                  type="monotone"
                  dataKey="activities"
                  stroke="hsl(var(--primary))"
                  strokeWidth={3}
                  dot={{ fill: "hsl(var(--primary))", strokeWidth: 2, r: 6 }}
                  name="Total Activities"
                />
                <Line type="monotone" dataKey="calls" stroke="#3b82f6" strokeWidth={2} dot={{ fill: "#3b82f6", strokeWidth: 2, r: 4 }} name="Calls" />
                <Line type="monotone" dataKey="meetings" stroke="#8b5cf6" strokeWidth={2} dot={{ fill: "#8b5cf6", strokeWidth: 2, r: 4 }} name="Meetings" />
                <Line type="monotone" dataKey="emails" stroke="#10b981" strokeWidth={2} dot={{ fill: "#10b981", strokeWidth: 2, r: 4 }} name="Emails" />
              </LineChart>
            </ResponsiveContainer>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
