// SalesTarget.tsx
import React, { useState, useEffect, useMemo, useCallback } from "react";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Plus, TrendingUp, TrendingDown, Edit } from "lucide-react";
import {
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ResponsiveContainer,
  Cell,
  PieChart,
  Pie,
  Legend,
} from "recharts";
import { AddTargetModal } from "@/components/modals/AddTargetModal";
import { useSalesTargets, SalesTarget as SalesTargetRow } from "@/hooks/useSalesTargets";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { useProfile } from "@/hooks/useProfile";
import { formatCurrency } from "@/lib/constants";
import { supabase } from "@/integrations/supabase/client";
import { Progress } from "@/components/ui/progress";
import { Badge } from "@/components/ui/badge";
import EditTargetModal, { EditTargetContext } from "@/components/modals/EditTargetModal";

function SalesTarget() {
  const { profile } = useProfile();
  const [selectedPeriod, setSelectedPeriod] = useState<string>("");
  const [isAddTargetOpen, setIsAddTargetOpen] = useState(false);

  const { targets, accountManagers, loading, fetchTargets } = useSalesTargets();

  const [achievedByProfileRevenue, setAchievedByProfileRevenue] = useState<Record<string, number>>({});
  const [achievedByProfileMargin, setAchievedByProfileMargin] = useState<Record<string, number>>({});
  const [loadingAchieved, setLoadingAchieved] = useState(false);

  const [editOpen, setEditOpen] = useState(false);
  const [editCtx, setEditCtx] = useState<EditTargetContext | null>(null);

  // Helper to get quarter date range
  const getQuarterRange = (period: string) => {
    const m = period.match(/Q([1-4])\s+(\d{4})/);
    if (!m) return { start: "", end: "" };
    const q = parseInt(m[1], 10);
    const year = parseInt(m[2], 10);
    const startMonthIdx = (q - 1) * 3;
    const start = new Date(year, startMonthIdx, 1);
    const end = new Date(year, startMonthIdx + 3, 0);
    const fmt = (d: Date) =>
      `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
    return { start: fmt(start), end: fmt(end) };
  };

  // Calculate dynamic period options - only show periods that have targets
  const availablePeriods = useMemo(() => {
    const periods = new Set<string>();
    targets.forEach((target) => {
      if (target.period_start) {
        const startDate = new Date(target.period_start);
        const month = startDate.getMonth() + 1;
        const year = startDate.getFullYear();
        let quarter = 1;
        if (month >= 1 && month <= 3) quarter = 1;
        else if (month >= 4 && month <= 6) quarter = 2;
        else if (month >= 7 && month <= 9) quarter = 3;
        else if (month >= 10 && month <= 12) quarter = 4;
        periods.add(`Q${quarter} ${year}`);
      }
    });
    return Array.from(periods).sort((a, b) => {
      const [aQ, aY] = a.split(" ");
      const [bQ, bY] = b.split(" ");
      const aYear = parseInt(aY);
      const bYear = parseInt(bY);
      const aQuarter = parseInt(aQ.substring(1));
      const bQuarter = parseInt(bQ.substring(1));
      if (aYear !== bYear) return bYear - aYear;
      return bQuarter - aQuarter;
    });
  }, [targets]);

  // Initialize: fetch account managers first, then targets
  useEffect(() => {
    if (profile) {
      if (profile.role === "head" || profile.role === "admin") {
        fetchTargets();
      } else if (accountManagers.length > 0) {
        fetchTargets();
      }
    }
  }, [profile, accountManagers, fetchTargets]);

  // Update selectedPeriod when availablePeriods changes
  useEffect(() => {
    if (availablePeriods.length > 0 && !selectedPeriod) {
      setSelectedPeriod(availablePeriods[0]);
    } else if (availablePeriods.length === 0 && targets.length > 0 && !selectedPeriod) {
      const firstTarget = targets[0];
      if (firstTarget.period_start) {
        const startDate = new Date(firstTarget.period_start);
        const month = startDate.getMonth() + 1;
        const year = startDate.getFullYear();
        let quarter = 1;
        if (month >= 1 && month <= 3) quarter = 1;
        else if (month >= 4 && month <= 6) quarter = 2;
        else if (month >= 7 && month <= 9) quarter = 3;
        else if (month >= 10 && month <= 12) quarter = 4;
        setSelectedPeriod(`Q${quarter} ${year}`);
      }
    }
  }, [availablePeriods, selectedPeriod, targets]);

  // Compute achieved revenue & margin from real data
  useEffect(() => {
    const computeActuals = async () => {
      if (accountManagers.length === 0) {
        setAchievedByProfileRevenue({});
        setAchievedByProfileMargin({});
        return;
      }

      const periodToUse = selectedPeriod || "Q1 2026";

      setLoadingAchieved(true);
      const { start, end } = getQuarterRange(periodToUse);
      if (!start || !end) {
        console.warn("Invalid period format:", periodToUse);
        setLoadingAchieved(false);
        return;
      }

      try {
        const amIds = accountManagers.map((am) => am.user_id);

        const { data } = await supabase.from("company_structure").select("user_id").in("user_id", amIds);

        const profiles = (data || []).map((row: any) => ({
          id: row.user_id,
          user_id: row.user_id,
        }));

        const profileToUser = new Map<string, string>();
        (profiles || []).forEach((p: any) => {
          if (p.id && p.user_id) profileToUser.set(p.id, p.user_id);
        });

        const ownerUserIds = Array.from(profileToUser.values());
        if (ownerUserIds.length === 0) {
          setAchievedByProfileRevenue({});
          setAchievedByProfileMargin({});
          setLoadingAchieved(false);
          return;
        }

        const { data: projects } = await supabase
          .from("projects")
          .select("opportunity_id, po_amount")
          .in("created_by", ownerUserIds)
          .gte("po_date", start)
          .lte("po_date", end);

        const wonProjects = (projects || []) as any[];
        const oppIds = wonProjects.map((o) => o.opportunity_id);

        const { data: opps } = await supabase
          .from("opportunities")
          .select("id, owner_id, amount, is_won, status, stage, expected_close_date")
          .in("id", oppIds)
          .or("is_won.eq.true,stage.eq.Closed Won")
          .neq("status", "archived");

        const wonOpps = (opps || []) as any[];

        const revenueByOwner: Record<string, number> = {};
        const marginByOwner: Record<string, number> = {};
        let costsByOpp: Record<string, number> = {};

        (projects || []).forEach((p: any) => {
          const amt = Number(p.po_amount) || 0;
          const opp = wonOpps.find((o) => o.id === p.opportunity_id);
          if (opp) {
            const owner = opp.owner_id;
            revenueByOwner[owner] = (revenueByOwner[owner] || 0) + amt;
          }
        });

        if (oppIds.length > 0) {
          const { data: items } = await supabase
            .from("pipeline_items")
            .select("opportunity_id, cost_of_goods, service_costs, other_expenses, status")
            .in("opportunity_id", oppIds)
            .eq("status", "won");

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
          if (opp) {
            const owner = opp.owner_id;
            marginByOwner[owner] = (marginByOwner[owner] || 0) + margin;
          }
        });

        const achievedRevByProfile: Record<string, number> = {};
        const achievedMarByProfile: Record<string, number> = {};

        Object.entries(revenueByOwner).forEach(([userId, rev]) => {
          achievedRevByProfile[userId] = rev;
        });

        Object.entries(marginByOwner).forEach(([userId, mar]) => {
          achievedMarByProfile[userId] = mar;
        });

        // Managers already “aggregated” in your current logic (kept as-is)
        accountManagers.forEach((manager) => {
          const teamMemberIds = new Set<string>();
          let managerRevenue = 0;
          let managerMargin = 0;

          teamMemberIds.forEach((memberId) => {
            managerRevenue += achievedRevByProfile[memberId] || 0;
            managerMargin += achievedMarByProfile[memberId] || 0;
          });

          if (!achievedRevByProfile[manager.user_id]) achievedRevByProfile[manager.user_id] = managerRevenue;
          if (!achievedMarByProfile[manager.user_id]) achievedMarByProfile[manager.user_id] = managerMargin;
        });

        setAchievedByProfileRevenue(achievedRevByProfile);
        setAchievedByProfileMargin(achievedMarByProfile);
      } catch (e) {
        console.error("❌ [SalesTarget] Error computing actuals:", e);
        setAchievedByProfileRevenue({});
        setAchievedByProfileMargin({});
      } finally {
        setLoadingAchieved(false);
      }
    };

    computeActuals();
  }, [selectedPeriod, accountManagers]);

  // Filter targets by selected period
  const filteredTargets = useMemo(() => {
    if (targets.length === 0) return [];
    if (!selectedPeriod) return targets;

    const { start, end } = getQuarterRange(selectedPeriod);
    if (!start || !end) return targets;

    const filtered = targets.filter((target) => {
      const targetStart = target.period_start;
      const targetEnd = target.period_end;
      if (!targetStart || !targetEnd) return false;

      const targetStartDate = new Date(targetStart);
      const targetEndDate = new Date(targetEnd);
      const periodStartDate = new Date(start);
      const periodEndDate = new Date(end);

      return targetStartDate <= periodEndDate && targetEndDate >= periodStartDate;
    });

    if (filtered.length === 0 && targets.length > 0) return targets;
    return filtered;
  }, [targets, selectedPeriod]);

  // Department metrics from real data
  const departmentMetrics = useMemo(() => {
    const targetMargin = filteredTargets.filter((t) => t.measure === "margin");
    const totalTarget = targetMargin.reduce((sum, t) => sum + Number(t.amount), 0);
    const totalAchieved = Object.values(achievedByProfileMargin).reduce((sum, v) => sum + v, 0);
    const gap = totalTarget - totalAchieved;

    return {
      target: totalTarget,
      achieved: totalAchieved,
      gap,
      percentage: totalTarget > 0 ? (totalAchieved / totalTarget) * 100 : 0,
    };
  }, [filteredTargets, achievedByProfileMargin]);

  const departmentMetricsRevenue = useMemo(() => {
    const targetRevenue = filteredTargets.filter((t) => t.measure === "revenue");
    const totalTarget = targetRevenue.reduce((sum, t) => sum + Number(t.amount), 0);
    const totalAchieved = Object.values(achievedByProfileRevenue).reduce((sum, v) => sum + v, 0);
    const gap = totalTarget - totalAchieved;

    return {
      target: totalTarget,
      achieved: totalAchieved,
      gap,
      percentage: totalTarget > 0 ? (totalAchieved / totalTarget) * 100 : 0,
    };
  }, [filteredTargets, achievedByProfileRevenue]);

  // Bar chart data (kept)
  const amPerformanceData = useMemo(() => {
    if (!filteredTargets || filteredTargets.length === 0) return [];

    const dataByAM = new Map<string, { name: string; target: number; achieved: number; role: string }>();

    accountManagers.forEach((am) => {
      const amTargets = filteredTargets.filter((t) => t.assigned_to === am.user_id);
      const revenueTarget = amTargets
        .filter((t) => t.measure === "revenue")
        .reduce((sum, t) => sum + Number(t.amount), 0);

      let revenueAchieved = achievedByProfileRevenue[am.user_id] || 0;

      const roleLabel = am.role === "manager" ? "MGR" : am.role === "head" ? "HEAD" : "AM";
      const displayName = `${am.full_name} (${roleLabel})`;

      dataByAM.set(am.user_id, {
        name: displayName,
        target: revenueTarget,
        achieved: revenueAchieved,
        role: am.role || "account_manager",
      });
    });

    const roleOrder = { head: 0, manager: 1, account_manager: 2 };
    return Array.from(dataByAM.values()).sort((a, b) => {
      const roleCompare =
        (roleOrder[a.role as keyof typeof roleOrder] || 3) - (roleOrder[b.role as keyof typeof roleOrder] || 3);
      return roleCompare !== 0 ? roleCompare : b.achieved - a.achieved;
    });
  }, [filteredTargets, accountManagers, achievedByProfileRevenue]);

  // Donut chart data (kept)
  const attainmentData = useMemo(() => {
    const achievementRate =
      departmentMetrics.target > 0 ? (departmentMetrics.achieved / departmentMetrics.target) * 100 : 0;
    return [
      {
        name: "Achieved",
        value: Math.round(achievementRate),
        fill:
          achievementRate >= 100
            ? "hsl(142, 76%, 36%)"
            : achievementRate >= 80
            ? "hsl(38, 92%, 50%)"
            : "hsl(var(--primary))",
      },
      {
        name: "Remaining",
        value: Math.round(Math.max(0, 100 - achievementRate)),
        fill: "hsl(var(--muted))",
      },
    ];
  }, [departmentMetrics]);

  // Table data for margin
  const amTableDataMargin = useMemo(() => {
    const roleOrder = { head: 0, manager: 1, account_manager: 2 };

    return accountManagers
      .map((am) => {
        const amTargets = filteredTargets.filter((t) => t.assigned_to === am.user_id && t.measure === "margin");
        const totalTarget = amTargets.reduce((sum, t) => sum + Number(t.amount), 0);

        let achieved = achievedByProfileMargin[am.user_id] ?? 0;
        const gap = totalTarget - achieved;

        let monthlyTarget = 0;
        let quarterlyTarget = 0;

        if (amTargets.length > 0) {
          amTargets.forEach((target) => {
            const periodStart = new Date(target.period_start);
            const periodEnd = new Date(target.period_end);
            if (!isNaN(periodStart.getTime()) && !isNaN(periodEnd.getTime())) {
              const monthsDiff =
                (periodEnd.getFullYear() - periodStart.getFullYear()) * 12 +
                (periodEnd.getMonth() - periodStart.getMonth()) +
                1;
              const safeMonths = Math.max(monthsDiff, 1);
              monthlyTarget += Number(target.amount) / safeMonths;

              if (safeMonths >= 3) quarterlyTarget += Number(target.amount) / Math.ceil(safeMonths / 3);
              else quarterlyTarget += Number(target.amount);
            }
          });
        } else {
          quarterlyTarget = 0;
        }

        let status = "No Target";
        if (totalTarget > 0) {
          if (gap <= 0) status = "On Track";
          else if (achieved > totalTarget * 1.05) status = "Ahead";
          else status = "Behind";
        }

        return {
          am: am.full_name,
          amId: am.user_id,
          role: am.role || "account_manager",
          monthlyTarget,
          quarterlyTarget: quarterlyTarget || 0,
          achieved,
          gap,
          status,
          measure: "margin" as const,
        };
      })
      .sort((a, b) => {
        const roleCompare =
          (roleOrder[a.role as keyof typeof roleOrder] || 3) - (roleOrder[b.role as keyof typeof roleOrder] || 3);
        if (roleCompare !== 0) return roleCompare;
        return b.quarterlyTarget - a.quarterlyTarget;
      });
  }, [filteredTargets, accountManagers, achievedByProfileMargin]);

  // Table data for revenue
  const amTableDataRevenue = useMemo(() => {
    const roleOrder = { head: 0, manager: 1, account_manager: 2 };

    return accountManagers
      .map((am) => {
        const amTargets = filteredTargets.filter((t) => t.assigned_to === am.user_id && t.measure === "revenue");
        const totalTarget = amTargets.reduce((sum, t) => sum + Number(t.amount), 0);

        let achieved = achievedByProfileRevenue[am.user_id] || 0;
        const gap = totalTarget - achieved;

        let monthlyTarget = 0;
        let quarterlyTarget = 0;

        if (amTargets.length > 0) {
          amTargets.forEach((target) => {
            const periodStart = new Date(target.period_start);
            const periodEnd = new Date(target.period_end);
            if (!isNaN(periodStart.getTime()) && !isNaN(periodEnd.getTime())) {
              const monthsDiff =
                (periodEnd.getFullYear() - periodStart.getFullYear()) * 12 +
                (periodEnd.getMonth() - periodStart.getMonth()) +
                1;
              const safeMonths = Math.max(monthsDiff, 1);
              monthlyTarget += Number(target.amount) / safeMonths;

              if (safeMonths >= 3) quarterlyTarget += Number(target.amount) / Math.ceil(safeMonths / 3);
              else quarterlyTarget += Number(target.amount);
            }
          });
        } else {
          quarterlyTarget = 0;
        }

        let status = "No Target";
        if (totalTarget > 0) {
          if (gap <= 0) status = "On Track";
          else if (achieved > totalTarget * 1.05) status = "Ahead";
          else status = "Behind";
        }

        return {
          am: am.full_name,
          amId: am.user_id,
          role: am.role || "account_manager",
          monthlyTarget,
          quarterlyTarget: quarterlyTarget || 0,
          achieved,
          gap,
          status,
          measure: "revenue" as const,
        };
      })
      .sort((a, b) => {
        const roleCompare =
          (roleOrder[a.role as keyof typeof roleOrder] || 3) - (roleOrder[b.role as keyof typeof roleOrder] || 3);
        if (roleCompare !== 0) return roleCompare;
        return b.quarterlyTarget - a.quarterlyTarget;
      });
  }, [filteredTargets, accountManagers, achievedByProfileRevenue]);

  // ✅ NEW: Target Ledger rows (edit per entry; supports overlaps)
  const ledgerRows = useMemo(() => {
    const roleOrder = { head: 0, manager: 1, account_manager: 2 };

    const byId = new Map(accountManagers.map((u) => [u.user_id, u]));
    const rows = (filteredTargets || []).map((t) => {
      const owner = byId.get(t.assigned_to);
      const role = owner?.role || "account_manager";
      const roleLabel = role === "manager" ? "Manager" : role === "head" ? "Head" : "Account Manager";
      const name = owner?.full_name || "(Unnamed)";
      const isSelf = !!profile?.user_id && t.assigned_to === profile.user_id;

      return {
        targetId: t.id,
        assignedTo: t.assigned_to,
        name,
        role,
        roleLabel,
        measure: t.measure as "revenue" | "margin",
        periodStart: t.period_start,
        periodEnd: t.period_end,
        amount: Number(t.amount) || 0,
        canEdit: !isSelf, // visibility already enforced by fetchTargets; keep only "cannot edit yourself"
      };
    });

    return rows.sort((a, b) => {
      const roleCompare =
        (roleOrder[a.role as keyof typeof roleOrder] || 3) - (roleOrder[b.role as keyof typeof roleOrder] || 3);
      if (roleCompare !== 0) return roleCompare;

      if (a.assignedTo !== b.assignedTo) return a.name.localeCompare(b.name);

      // revenue first then margin (optional)
      if (a.measure !== b.measure) return a.measure === "revenue" ? -1 : 1;

      // newest period first
      return new Date(b.periodStart).getTime() - new Date(a.periodStart).getTime();
    });
  }, [filteredTargets, accountManagers, profile?.user_id]);

  const openEditLedger = (row: {
    targetId: string;
    name: string;
    measure: "revenue" | "margin";
    periodStart: string;
    periodEnd: string;
    amount: number;
  }) => {
    setEditCtx({
      targetId: row.targetId,
      assignedToName: row.name || "(Unnamed)",
      measure: row.measure,
      periodLabel: `${row.periodStart} → ${row.periodEnd}`,
      currentAmount: Number(row.amount) || 0,
    });
    setEditOpen(true);
  };

  const pageTitle = profile?.role === "head" ? "Manager Target" : "Sales Target";
  const isLoading = loading || loadingAchieved;

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h1 className="text-3xl font-bold text-foreground">{pageTitle}</h1>
          <p className="text-muted-foreground">
            Monitor and manage sales targets for {selectedPeriod || "selected period"} {"(base on actual PO created)"}
          </p>
        </div>
        <div className="flex items-center gap-4">
          <Button className="gap-2" onClick={() => setIsAddTargetOpen(true)}>
            <Plus className="h-4 w-4" />
            Add Target
          </Button>
          <div className="flex items-center gap-2">
            <span className="text-sm font-medium">Period</span>
            <Select value={selectedPeriod} onValueChange={setSelectedPeriod}>
              <SelectTrigger className="w-32">
                <SelectValue placeholder="Select period" />
              </SelectTrigger>
              <SelectContent>
                {availablePeriods.length > 0 ? (
                  availablePeriods.map((period) => (
                    <SelectItem key={period} value={period}>
                      {period}
                    </SelectItem>
                  ))
                ) : (
                  <SelectItem value="Q1 2026">Q1 2026</SelectItem>
                )}
              </SelectContent>
            </Select>
          </div>
        </div>
      </div>

      {/* Key Metrics - Margin */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-sm font-medium text-muted-foreground">Margin Target</CardTitle>
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold">{formatCurrency(departmentMetrics.target)}</div>
            <div className="flex items-center gap-2 mt-2">
              <Progress value={departmentMetrics.percentage} className="h-2" />
              <span className="text-xs text-muted-foreground">{departmentMetrics.percentage.toFixed(1)}%</span>
            </div>
          </CardContent>
        </Card>
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-sm font-medium text-muted-foreground">Margin Achieved</CardTitle>
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold text-green-600">{formatCurrency(departmentMetrics.achieved)}</div>
            <div className="flex items-center gap-1 mt-2">
              {departmentMetrics.percentage >= 100 ? (
                <TrendingUp className="h-4 w-4 text-green-600" />
              ) : (
                <TrendingDown className="h-4 w-4 text-orange-600" />
              )}
              <span className="text-xs text-muted-foreground">
                {departmentMetrics.achieved > 0 ? "Real data from projects" : "No projects yet"}
              </span>
            </div>
          </CardContent>
        </Card>
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-sm font-medium text-muted-foreground">Margin Gap</CardTitle>
          </CardHeader>
          <CardContent>
            <div className={`text-2xl font-bold ${departmentMetrics.gap > 0 ? "text-red-600" : "text-green-600"}`}>
              {formatCurrency(Math.abs(departmentMetrics.gap))}
            </div>
            <p className="text-xs text-muted-foreground mt-2">
              {departmentMetrics.gap > 0 ? "Remaining to achieve" : "Target exceeded"}
            </p>
          </CardContent>
        </Card>
      </div>

      {/* Key Metrics - Revenue */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-sm font-medium text-muted-foreground">Revenue Target</CardTitle>
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold">{formatCurrency(departmentMetricsRevenue.target)}</div>
            <div className="flex items-center gap-2 mt-2">
              <Progress value={departmentMetricsRevenue.percentage} className="h-2" />
              <span className="text-xs text-muted-foreground">{departmentMetricsRevenue.percentage.toFixed(1)}%</span>
            </div>
          </CardContent>
        </Card>
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-sm font-medium text-muted-foreground">Revenue Achieved</CardTitle>
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold text-green-600">{formatCurrency(departmentMetricsRevenue.achieved)}</div>
            <div className="flex items-center gap-1 mt-2">
              {departmentMetricsRevenue.percentage >= 100 ? (
                <TrendingUp className="h-4 w-4 text-green-600" />
              ) : (
                <TrendingDown className="h-4 w-4 text-orange-600" />
              )}
              <span className="text-xs text-muted-foreground">
                {departmentMetricsRevenue.achieved > 0 ? "Real data from projects" : "No projects yet"}
              </span>
            </div>
          </CardContent>
        </Card>
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-sm font-medium text-muted-foreground">Revenue Gap</CardTitle>
          </CardHeader>
          <CardContent>
            <div className={`text-2xl font-bold ${departmentMetricsRevenue.gap > 0 ? "text-red-600" : "text-green-600"}`}>
              {formatCurrency(Math.abs(departmentMetricsRevenue.gap))}
            </div>
            <p className="text-xs text-muted-foreground mt-2">
              {departmentMetricsRevenue.gap > 0 ? "Remaining to achieve" : "Target exceeded"}
            </p>
          </CardContent>
        </Card>
      </div>

      {/* Charts */}
      <div className="grid grid-cols-1 xl:grid-cols-3 gap-6">
        <div className="xl:col-span-2">
          <Card>
            <CardHeader>
              <CardTitle>Team Performance - Revenue</CardTitle>
              <CardDescription>Target vs Achieved by team member</CardDescription>
            </CardHeader>
            <CardContent className="p-6">
              <div className="h-80">
                {isLoading ? (
                  <div className="flex items-center justify-center h-full">
                    <span className="text-muted-foreground">Loading chart data...</span>
                  </div>
                ) : amPerformanceData.length > 0 ? (
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={amPerformanceData} margin={{ top: 20, right: 30, left: 20, bottom: 80 }}>
                      <CartesianGrid strokeDasharray="3 3" />
                      <XAxis dataKey="name" angle={-45} textAnchor="end" height={100} fontSize={11} />
                      <YAxis fontSize={12} />
                      <Tooltip formatter={(value: number) => formatCurrency(value)} labelStyle={{ color: "#000" }} />
                      <Legend />
                      <Bar dataKey="target" fill="hsl(var(--muted-foreground))" name="Target" />
                      <Bar dataKey="achieved" fill="hsl(var(--primary))" name="Achieved" />
                    </BarChart>
                  </ResponsiveContainer>
                ) : (
                  <div className="flex items-center justify-center h-full">
                    <span className="text-muted-foreground">No data available</span>
                  </div>
                )}
              </div>
            </CardContent>
          </Card>
        </div>

        <Card>
          <CardHeader>
            <CardTitle className="text-center">Margin Attainment</CardTitle>
            <CardDescription className="text-center">Achievement percentage</CardDescription>
          </CardHeader>
          <CardContent className="flex items-center justify-center">
            <div className="relative">
              <ResponsiveContainer width={200} height={200}>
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
                <div className="text-center">
                  <span className="text-3xl font-bold">{attainmentData[0]?.value || 0}%</span>
                  <p className="text-xs text-muted-foreground mt-1">Achieved</p>
                </div>
              </div>
            </div>
          </CardContent>
        </Card>
      </div>

      {/* Margin Table (summary only; edit moved to ledger) */}
      <Card>
        <CardHeader>
          <CardTitle>Margin Performance</CardTitle>
          <CardDescription>Detailed breakdown by team member</CardDescription>
        </CardHeader>
        <CardContent className="p-0">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Team Member</TableHead>
                <TableHead>Role</TableHead>
                <TableHead className="text-right">Monthly Target</TableHead>
                <TableHead className="text-right">Quarterly Target</TableHead>
                <TableHead className="text-right">Achieved</TableHead>
                <TableHead className="text-right">Gap</TableHead>
                <TableHead>Status</TableHead>
                <TableHead className="text-right">Progress</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {isLoading ? (
                <TableRow>
                  <TableCell colSpan={8} className="text-center">
                    Loading targets...
                  </TableCell>
                </TableRow>
              ) : amTableDataMargin.length > 0 ? (
                amTableDataMargin.map((row, index) => {
                  const roleLabel = row.role === "manager" ? "Manager" : row.role === "head" ? "Head" : "Account Manager";
                  const bgClass = row.role === "head" ? "bg-muted/50" : row.role === "manager" ? "bg-muted/30" : "";
                  const progress = row.quarterlyTarget > 0 ? (row.achieved / row.quarterlyTarget) * 100 : 0;

                  return (
                    <TableRow key={row.amId || index} className={bgClass}>
                      <TableCell className="font-medium">{row.am}</TableCell>
                      <TableCell>
                        <Badge variant="secondary">{roleLabel}</Badge>
                      </TableCell>
                      <TableCell className="text-right">{formatCurrency(row.monthlyTarget)}</TableCell>
                      <TableCell className="text-right font-semibold">{formatCurrency(row.quarterlyTarget)}</TableCell>
                      <TableCell className="text-right">{formatCurrency(row.achieved)}</TableCell>
                      <TableCell className={`text-right font-semibold ${row.gap > 0 ? "text-red-600" : "text-green-600"}`}>
                        {formatCurrency(Math.abs(row.gap))}
                      </TableCell>
                      <TableCell>
                        <Badge
                          variant={
                            row.status === "On Track" || row.status === "Ahead"
                              ? "default"
                              : row.status === "No Target"
                              ? "outline"
                              : "destructive"
                          }
                          className={row.status === "Ahead" ? "bg-green-600" : row.status === "On Track" ? "bg-blue-600" : ""}
                        >
                          {row.status}
                        </Badge>
                      </TableCell>
                      <TableCell className="text-right">
                        <div className="flex items-center gap-2 justify-end">
                          <Progress value={progress} className="w-24 h-2" />
                          <span className="text-xs w-12 text-right">{progress.toFixed(1)}%</span>
                        </div>
                      </TableCell>
                    </TableRow>
                  );
                })
              ) : (
                <TableRow>
                  <TableCell colSpan={8} className="text-center">
                    No team members found
                  </TableCell>
                </TableRow>
              )}
            </TableBody>
          </Table>
        </CardContent>
      </Card>

      {/* Revenue Table (summary only; edit moved to ledger) */}
      <Card>
        <CardHeader>
          <CardTitle>Revenue Performance</CardTitle>
          <CardDescription>Detailed breakdown by team member</CardDescription>
        </CardHeader>
        <CardContent className="p-0">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Team Member</TableHead>
                <TableHead>Role</TableHead>
                <TableHead className="text-right">Monthly Target</TableHead>
                <TableHead className="text-right">Quarterly Target</TableHead>
                <TableHead className="text-right">Achieved</TableHead>
                <TableHead className="text-right">Gap</TableHead>
                <TableHead>Status</TableHead>
                <TableHead className="text-right">Progress</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {isLoading ? (
                <TableRow>
                  <TableCell colSpan={8} className="text-center">
                    Loading targets...
                  </TableCell>
                </TableRow>
              ) : amTableDataRevenue.length > 0 ? (
                amTableDataRevenue.map((row, index) => {
                  const roleLabel = row.role === "manager" ? "Manager" : row.role === "head" ? "Head" : "Account Manager";
                  const bgClass = row.role === "head" ? "bg-muted/50" : row.role === "manager" ? "bg-muted/30" : "";
                  const progress = row.quarterlyTarget > 0 ? (row.achieved / row.quarterlyTarget) * 100 : 0;

                  return (
                    <TableRow key={row.amId || index} className={bgClass}>
                      <TableCell className="font-medium">{row.am}</TableCell>
                      <TableCell>
                        <Badge variant="secondary">{roleLabel}</Badge>
                      </TableCell>
                      <TableCell className="text-right">{formatCurrency(row.monthlyTarget)}</TableCell>
                      <TableCell className="text-right font-semibold">{formatCurrency(row.quarterlyTarget)}</TableCell>
                      <TableCell className="text-right">{formatCurrency(row.achieved)}</TableCell>
                      <TableCell className={`text-right font-semibold ${row.gap > 0 ? "text-red-600" : "text-green-600"}`}>
                        {formatCurrency(Math.abs(row.gap))}
                      </TableCell>
                      <TableCell>
                        <Badge
                          variant={
                            row.status === "On Track" || row.status === "Ahead"
                              ? "default"
                              : row.status === "No Target"
                              ? "outline"
                              : "destructive"
                          }
                          className={row.status === "Ahead" ? "bg-green-600" : row.status === "On Track" ? "bg-blue-600" : ""}
                        >
                          {row.status}
                        </Badge>
                      </TableCell>
                      <TableCell className="text-right">
                        <div className="flex items-center gap-2 justify-end">
                          <Progress value={progress} className="w-24 h-2" />
                          <span className="text-xs w-12 text-right">{progress.toFixed(1)}%</span>
                        </div>
                      </TableCell>
                    </TableRow>
                  );
                })
              ) : (
                <TableRow>
                  <TableCell colSpan={8} className="text-center">
                    No team members found
                  </TableCell>
                </TableRow>
              )}
            </TableBody>
          </Table>
        </CardContent>
      </Card>

      {/* ✅ NEW: Target Ledger (edit each entry here) */}
      <Card>
        <CardHeader>
          <CardTitle>Target Ledger</CardTitle>
          <CardDescription>Edit targets per entry (supports overlapping periods). Changes still logged via existing RPC.</CardDescription>
        </CardHeader>
        <CardContent className="p-0">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Team Member</TableHead>
                <TableHead>Role</TableHead>
                <TableHead>Measure</TableHead>
                <TableHead>Period</TableHead>
                <TableHead className="text-right">Amount</TableHead>
                <TableHead className="text-right">Actions</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {isLoading ? (
                <TableRow>
                  <TableCell colSpan={6} className="text-center">
                    Loading ledger...
                  </TableCell>
                </TableRow>
              ) : ledgerRows.length > 0 ? (
                ledgerRows.map((r) => {
                  const bgClass = r.role === "head" ? "bg-muted/50" : r.role === "manager" ? "bg-muted/30" : "";
                  const measureBadge =
                    r.measure === "revenue"
                      ? "bg-blue-600 text-white hover:bg-blue-600"
                      : "bg-green-600 text-white hover:bg-green-600";

                  return (
                    <TableRow key={r.targetId} className={bgClass}>
                      <TableCell className="font-medium">{r.name}</TableCell>
                      <TableCell>
                        <Badge variant="secondary">{r.roleLabel}</Badge>
                      </TableCell>
                      <TableCell>
                        <Badge className={measureBadge}>{r.measure.toUpperCase()}</Badge>
                      </TableCell>
                      <TableCell className="text-muted-foreground">
                        {r.periodStart} → {r.periodEnd}
                      </TableCell>
                      <TableCell className="text-right font-semibold">{formatCurrency(r.amount)}</TableCell>
                      <TableCell className="text-right">
                        <Button
                          variant="ghost"
                          size="sm"
                          className="gap-2"
                          disabled={!r.canEdit}
                          onClick={() =>
                            openEditLedger({
                              targetId: r.targetId,
                              name: r.name,
                              measure: r.measure,
                              periodStart: r.periodStart,
                              periodEnd: r.periodEnd,
                              amount: r.amount,
                            })
                          }
                        >
                          <Edit className="h-4 w-4" />
                          Edit
                        </Button>
                      </TableCell>
                    </TableRow>
                  );
                })
              ) : (
                <TableRow>
                  <TableCell colSpan={6} className="text-center">
                    No targets found for this period
                  </TableCell>
                </TableRow>
              )}
            </TableBody>
          </Table>
        </CardContent>
      </Card>

      {/* Add Target Modal */}
      <AddTargetModal
        open={isAddTargetOpen}
        onOpenChange={setIsAddTargetOpen}
        onTargetAdded={() => {
          fetchTargets();
          if (selectedPeriod) {
            setTimeout(() => fetchTargets(selectedPeriod), 100);
          }
        }}
      />

      {/* ✅ Edit Target Modal */}
      <EditTargetModal
        open={editOpen}
        onOpenChange={setEditOpen}
        context={editCtx}
        onSaved={() => {
          fetchTargets();
          if (selectedPeriod) {
            setTimeout(() => fetchTargets(selectedPeriod), 100);
          }
        }}
      />
    </div>
  );
}

export default SalesTarget;
