// DepartmentPerformanceOverview.tsx
// PATCH: fix infinite skeleton by removing dependency on outdated getVisibleUserIds(entity_id),
//        add robust loading/empty states, and compute actuals from the loaded accountManagers list.

import React, { useEffect, useMemo, useState } from "react";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import {
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ResponsiveContainer,
  PieChart,
  Pie,
  Cell,
} from "recharts";
import { TrendingUp } from "lucide-react";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { useSalesTargets } from "@/hooks/useSalesTargets";
import { supabase } from "@/integrations/supabase/client";
import { useProfile } from "@/hooks/useProfile";
import { Skeleton } from "@/components/ui/skeleton";

interface DepartmentPerformanceOverviewProps {
  selectedPeriod?: string;
}

function DepartmentPerformanceSkeleton() {
  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div className="space-y-2">
          <Skeleton className="h-7 w-64" />
          <Skeleton className="h-4 w-96" />
        </div>
        <Skeleton className="h-10 w-48" />
      </div>

      <div className="grid grid-cols-1 xl:grid-cols-3 gap-6">
        <Card>
          <CardHeader>
            <Skeleton className="h-5 w-64" />
            <Skeleton className="h-4 w-80" />
          </CardHeader>
          <CardContent>
            <Skeleton className="h-80 w-full rounded-md" />
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="items-center">
            <Skeleton className="h-5 w-40" />
            <Skeleton className="h-4 w-32" />
          </CardHeader>
          <CardContent className="flex items-center justify-center">
            <Skeleton className="h-[200px] w-[200px] rounded-full" />
          </CardContent>
        </Card>
      </div>
    </div>
  );
}

export function DepartmentPerformanceOverview({
  selectedPeriod = "Q1 2026",
}: DepartmentPerformanceOverviewProps) {
  const { profile } = useProfile();
  const { targets, accountManagers, fetchTargets, fetchAccountManagers, loading } =
    useSalesTargets();

  const [measure, setMeasure] = useState<"revenue" | "margin">("revenue");
  const [achievedByUserRevenue, setAchievedByUserRevenue] = useState<Record<string, number>>({});
  const [achievedByUserMargin, setAchievedByUserMargin] = useState<Record<string, number>>({});
  const [loadingActuals, setLoadingActuals] = useState(true);

  const getQuarterRange = (period: string) => {
    const m = period?.match(/Q([1-4])\s+(\d{4})/);
    if (!m) return { start: "", end: "" };
    const q = parseInt(m[1], 10);
    const year = parseInt(m[2], 10);
    const startMonthIdx = (q - 1) * 3;
    const start = new Date(year, startMonthIdx, 1);
    const end = new Date(year, startMonthIdx + 3, 0);
    const fmt = (d: Date) =>
      `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(
        d.getDate()
      ).padStart(2, "0")}`;
    return { start: fmt(start), end: fmt(end) };
  };

  useEffect(() => {
    if (!profile) return;
    let cancelled = false;

    const load = async () => {
      await fetchAccountManagers();
      await fetchTargets(selectedPeriod);
      if (cancelled) return;
    };

    load();
    return () => {
      cancelled = true;
    };
  }, [profile, selectedPeriod, fetchAccountManagers, fetchTargets]);

  // PATCH: compute from accountManagers list (already role/visibility filtered inside hook)
  useEffect(() => {
    if (!profile) return;

    // Wait for team list to be known (even if empty).
    if (loading) return;

    let cancelled = false;

    const computeActuals = async () => {
      setLoadingActuals(true);
      try {
        const teamUserIds = (accountManagers || [])
          .map((m) => m.user_id)
          .filter(Boolean)
          .filter((id) => id !== profile.user_id);

        // If no team, stop loading and show empty state (not skeleton forever).
        if (teamUserIds.length === 0) {
          setAchievedByUserRevenue({});
          setAchievedByUserMargin({});
          return;
        }

        const { start, end } = getQuarterRange(selectedPeriod);
        if (!start || !end) return;

        // Won opportunities within selected period
        const { data: opps, error: oppErr } = await supabase
          .from("opportunities")
          .select("id, owner_id, amount, is_won, status, stage, expected_close_date")
          .in("owner_id", teamUserIds)
          .or("is_won.eq.true,stage.eq.Closed Won")
          .neq("status", "archived")
          .gte("expected_close_date", start)
          .lte("expected_close_date", end);

        if (oppErr) throw oppErr;

        const wonOpps = (opps || []) as any[];
        const oppIds = wonOpps.map((o) => o.id).filter(Boolean);

        const revenueByOwner: Record<string, number> = {};
        const marginByOwner: Record<string, number> = {};
        const costsByOpp: Record<string, number> = {};

        if (oppIds.length > 0) {
          const { data: projects, error: projErr } = await supabase
            .from("projects")
            .select("opportunity_id, po_amount")
            .in("opportunity_id", oppIds);

          if (projErr) throw projErr;

          const projectOppIds = (projects || [])
            .map((p: any) => p.opportunity_id)
            .filter(Boolean);

          (projects || []).forEach((p: any) => {
            const amt = Number(p.po_amount) || 0;
            const opp = wonOpps.find((o) => o.id === p.opportunity_id);
            if (!opp) return;
            const owner = opp.owner_id;
            revenueByOwner[owner] = (revenueByOwner[owner] || 0) + amt;
          });

          if (projectOppIds.length > 0) {
            const { data: items, error: itemErr } = await supabase
              .from("pipeline_items")
              .select("opportunity_id, cost_of_goods, service_costs, other_expenses, status")
              .in("opportunity_id", projectOppIds)
              .eq("status", "won");

            if (itemErr) throw itemErr;

            (items || []).forEach((it: any) => {
              const cogs = Number(it.cost_of_goods) || 0;
              const svc = Number(it.service_costs) || 0;
              const other = Number(it.other_expenses) || 0;
              const total = cogs + svc + other;
              if (total > 0) {
                costsByOpp[it.opportunity_id] = (costsByOpp[it.opportunity_id] || 0) + total;
              }
            });
          }

          (projects || []).forEach((p: any) => {
            const amt = Number(p.po_amount) || 0;
            const cost = costsByOpp[p.opportunity_id] || 0;
            const margin = Math.max(0, amt - cost);
            const opp = wonOpps.find((o) => o.id === p.opportunity_id);
            if (!opp) return;
            const owner = opp.owner_id;
            marginByOwner[owner] = (marginByOwner[owner] || 0) + margin;
          });
        }

        if (cancelled) return;
        setAchievedByUserRevenue(revenueByOwner);
        setAchievedByUserMargin(marginByOwner);
      } catch (e) {
        console.error("Error computing actuals:", e);
        if (!cancelled) {
          setAchievedByUserRevenue({});
          setAchievedByUserMargin({});
        }
      } finally {
        if (!cancelled) setLoadingActuals(false);
      }
    };

    computeActuals();

    return () => {
      cancelled = true;
    };
  }, [profile, selectedPeriod, accountManagers, loading]);

  const accountManagerPerformanceData = useMemo(() => {
    if (!accountManagers || accountManagers.length === 0) return [];

    return accountManagers
      .filter((am) => am.user_id && (!profile?.user_id || am.user_id !== profile.user_id))
      .map((am) => {
        const targetSum = (targets || [])
          .filter((t) => t.assigned_to === am.user_id && t.measure === measure)
          .reduce((sum, t) => sum + Number(t.amount), 0);

        const achieved =
          measure === "revenue"
            ? (achievedByUserRevenue[am.user_id] ?? 0)
            : (achievedByUserMargin[am.user_id] ?? 0);

        const gap = Math.max(0, targetSum - achieved);

        return {
          name: am.full_name,
          target: targetSum,
          achieved,
          gap,
        };
      });
  }, [accountManagers, targets, measure, achievedByUserRevenue, achievedByUserMargin, profile?.user_id]);

  const attainmentData = useMemo(() => {
    const totalTarget = accountManagerPerformanceData.reduce((sum, am) => sum + (am.target || 0), 0);
    const totalAchieved = accountManagerPerformanceData.reduce((sum, am) => sum + (am.achieved || 0), 0);
    const achievementRate = totalTarget > 0 ? (totalAchieved / totalTarget) * 100 : 0;

    return [
      { name: "Achieved", value: Math.round(achievementRate), fill: "hsl(var(--primary))" },
      { name: "Remaining", value: Math.round(Math.max(0, 100 - achievementRate)), fill: "hsl(var(--muted))" },
    ];
  }, [accountManagerPerformanceData]);

  const formatCurrency = (value: number) => {
    return new Intl.NumberFormat("id-ID", {
      style: "currency",
      currency: "IDR",
      minimumFractionDigits: 0,
      maximumFractionDigits: 0,
    }).format(value);
  };

  // PATCH: stop skeleton once loading finishes, even if no team.
  const isLoading = !profile || loading || loadingActuals;

  if (isLoading) return <DepartmentPerformanceSkeleton />;

  // Empty state (no team members / no visibility)
  if (!accountManagers || accountManagers.filter((m) => m.user_id !== profile?.user_id).length === 0) {
    return (
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <TrendingUp className="h-5 w-5" />
            Department Performance
          </CardTitle>
          <CardDescription>
            No team members found for your current client/division visibility. Please check company hierarchy and profile
            client_id/division_id.
          </CardDescription>
        </CardHeader>
      </Card>
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h2 className="text-2xl font-bold text-foreground flex items-center gap-2">
            <TrendingUp className="h-6 w-6" />
            Department Performance
          </h2>
          <p className="text-muted-foreground">
            {"Track account manager performance within your department (based on opportunities expected close date)"}
          </p>
        </div>
        <div className="w-48">
          <Select value={measure} onValueChange={(v) => setMeasure(v as "revenue" | "margin")}>
            <SelectTrigger>
              <SelectValue placeholder="Measure" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="revenue">Revenue</SelectItem>
              <SelectItem value="margin">Margin</SelectItem>
            </SelectContent>
          </Select>
        </div>
      </div>

      <div className="grid grid-cols-1 xl:grid-cols-3 gap-6">
        <div className="xl:col-span-2">
          <Card>
            <CardHeader>
              <CardTitle>Account Manager Performance</CardTitle>
              <CardDescription>
                Target vs Achievement by Account Manager — {measure === "revenue" ? "Revenue" : "Margin"}
              </CardDescription>
            </CardHeader>
            <CardContent>
              <div className="h-80">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={accountManagerPerformanceData} margin={{ top: 20, right: 30, left: 20, bottom: 60 }}>
                    <CartesianGrid strokeDasharray="3 3" />
                    <XAxis dataKey="name" angle={-45} textAnchor="end" height={80} fontSize={12} />
                    <YAxis fontSize={12} />
                    <Tooltip formatter={(value) => formatCurrency(Number(value))} />
                    <Bar dataKey="target" fill="hsl(var(--muted))" name="Target" radius={[2, 2, 0, 0]} />
                    <Bar dataKey="achieved" fill="hsl(var(--primary))" name="Achieved" radius={[2, 2, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </CardContent>
          </Card>
        </div>

        <Card>
          <CardHeader>
            <CardTitle className="text-center">Overall Attainment</CardTitle>
            <CardDescription className="text-center">
              {measure === "revenue" ? "Revenue" : "Margin"} Attainment
            </CardDescription>
          </CardHeader>
          <CardContent className="flex items-center justify-center">
            <div className="relative w-[200px] h-[200px]">
              <ResponsiveContainer width="100%" height="100%">
                <PieChart>
                  <Pie
                    data={attainmentData}
                    cx={100}
                    cy={100}
                    innerRadius={60}
                    outerRadius={90}
                    startAngle={90}
                    endAngle={450}
                    dataKey="value"
                  >
                    {attainmentData.map((entry, index) => (
                      <Cell key={`cell-${index}`} fill={entry.fill} />
                    ))}
                  </Pie>
                </PieChart>
              </ResponsiveContainer>

              <div className="absolute inset-0 flex items-center justify-center">
                <span className="text-3xl font-bold">{attainmentData[0]?.value || 0}%</span>
              </div>
            </div>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
