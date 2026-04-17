// SalesSummary.tsx
import React, { useState, useEffect, useCallback, useMemo } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Progress } from "@/components/ui/progress";
import { AddProjectModal } from "@/components/modals/AddProjectModal";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/hooks/useAuth";
import { useProfile, getVisibleUserIds } from "@/hooks/useProfile";
import {
  TrendingUp,
  Target,
  Users,
  Phone,
  Video,
  Building,
  AlertTriangle,
  Plus,
} from "lucide-react";
import { useNavigate } from "react-router-dom";
import { Textarea } from "@/components/ui/textarea";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";

type ProjectLedgerRow = {
  id: string;
  name: string;
  po_number: string | null;
  po_amount: number | null;
  po_date: string | null;
  status: string | null;
  notes: string | null;
  payment_type: string | null;
  cbd_due_date: string | null;
  top_due_date: string | null;
  created_at: string;
};

const SalesSummary = () => {
  const [showAddProjectModal, setShowAddProjectModal] = useState(false);
  // Current period
  const [totalRevenue, setTotalRevenue] = useState(0);
  const [totalMargin, setTotalMargin] = useState(0);

  // Previous period
  const [previousRevenue, setPreviousRevenue] = useState(0);
  const [previousTotalMargin, setPreviousTotalMargin] = useState(0);
  const [dealsClosed, setDealsClosed] = useState({ won: 0, lost: 0 });
  const [pipelineValue, setPipelineValue] = useState({ total: 0, count: 0 });
  const [dealsByStage, setDealsByStage] = useState([]);
  const [topPerformers, setTopPerformers] = useState([]);
  const [alerts, setAlerts] = useState([]);
  const [customerInsights, setCustomerInsights] = useState({ newCustomers: 0 });
  const [activitySummary, setActivitySummary] = useState({
    calls: 0,
    meetings: 0,
    visits: 0,
  });
  const [loading, setLoading] = useState(true);
  const { user } = useAuth();
  const { profile } = useProfile();
  const [visibleUserIds, setVisibleUserIds] = useState<string[]>([]);
  const [achievement, setAchievement] = useState({
    revenue: { actual: 0, target: 0, percentage: 0, increment: 0 },
    margin: { actual: 0, target: 0, percentage: 0, increment: 0 },
  });

  // ---- Project Ledger (NEW) ----
  const [projectLedger, setProjectLedger] = useState<ProjectLedgerRow[]>([]);
  const [savingNotes, setSavingNotes] = useState<Record<string, boolean>>({});
  const [draftNotes, setDraftNotes] = useState<Record<string, string>>({});

  // ---- Period Selector (Quarter-based) ----
  const now = new Date();
  const currentYear = now.getFullYear();
  const currentQuarter = Math.floor(now.getMonth() / 3) + 1;

  const [selectedYear, setSelectedYear] = useState<number>(currentYear);
  const [selectedQuarter, setSelectedQuarter] = useState<number>(currentQuarter);

  const yearOptions = useMemo(
    () => [currentYear - 1, currentYear, currentYear + 1],
    [currentYear]
  );
  const quarterOptions = useMemo(() => [1, 2, 3, 4], []);

  const { startDate, endDate } = useMemo(() => {
    return getQuarterDateRange(selectedYear, selectedQuarter);
  }, [selectedYear, selectedQuarter]);

  const dateRange = formatDateRange(startDate, endDate);
  const navigate = useNavigate();

  useEffect(() => {
    if (!profile) return;

    let active = true;

    const load = async () => {
      try {
        const ids = await getVisibleUserIds(profile);
        if (active) setVisibleUserIds(ids);
      } catch (err) {
        console.error("Failed to load visible user IDs", err);
      }
    };

    load();

    return () => {
      active = false;
    };
  }, [profile]);

  const getProjectDueDate = (p: ProjectLedgerRow): string | null => {
    const d = p.cbd_due_date || p.top_due_date || null;
    return d;
  };

  const formatDate = (d: string | null | undefined) => {
    if (!d) return "-";
    const dt = new Date(d);
    if (Number.isNaN(dt.getTime())) return "-";
    return dt.toLocaleDateString("en-GB");
  };

  const updateProjectNotes = useCallback(
    async (projectId: string) => {
      const newNotes = (draftNotes[projectId] ?? "").trim();

      try {
        setSavingNotes((prev) => ({ ...prev, [projectId]: true }));

        const { error } = await supabase
          .from("projects")
          .update({
            notes: newNotes.length ? newNotes : null,
            updated_at: new Date().toISOString(),
          })
          .eq("id", projectId);

        if (error) throw error;

        setProjectLedger((prev) =>
          prev.map((p) =>
            p.id === projectId ? { ...p, notes: newNotes.length ? newNotes : null } : p
          )
        );
      } catch (err) {
        console.error("Failed to update project notes:", err);
      } finally {
        setSavingNotes((prev) => ({ ...prev, [projectId]: false }));
      }
    },
    [draftNotes]
  );

  // Fetch all data
  const fetchAllData = useCallback(async () => {
    if (!user) return;
    if (!visibleUserIds) return;

    try {
      setLoading(true);

      // Fetch opportunities data for scope (digunakan untuk metrik non-revenue/margin)
      const oppRes: any = await supabase
        .from("opportunities")
        .select(
          "id, amount, status, stage, is_won, is_closed, expected_close_date, owner_id"
        )
        .in("owner_id", visibleUserIds);
      if (oppRes?.error) throw oppRes.error;
      const opportunities: any[] = oppRes?.data || [];

      // Hitung Revenue dan Margin
      const opportunityIds = (opportunities || []).map((o: any) => o.id);
      const wonOppsEarly = (opportunities || []).filter(
        (opp: any) =>
          (opp.status === "won" || opp.is_won === true || opp.stage === "Closed Won") &&
          opp.status !== "archived"
      );
      const wonOpportunityIdsEarly = (wonOppsEarly || []).map((o: any) => o.id);

      // Calculate period length in days
      const periodDays =
        Math.ceil((endDate.getTime() - startDate.getTime()) / (1000 * 60 * 60 * 24)) + 1;

      // Calculate previous period start and end
      const previousEnd = new Date(startDate);
      previousEnd.setDate(previousEnd.getDate() - 1);

      const previousStart = new Date(previousEnd);
      previousStart.setDate(previousStart.getDate() - (periodDays - 1));

      // ---------------- CURRENT PERIOD ----------------

      // Revenue ONLY from created projects (projects table)
      let projects: any[] = [];
      let actualRevenue = 0;
      let costBaseOpportunityIds: string[] = [];

      if (opportunityIds.length > 0) {
        const projRes: any = await supabase
          .from("projects")
          .select("id, po_amount, opportunity_id")
          .in("opportunity_id", opportunityIds)
          .gte("po_date", startDate.toISOString().split("T")[0])
          .lte("po_date", endDate.toISOString().split("T")[0]);

        if (projRes?.error) {
          console.warn("Projects fetch failed, revenue = 0:", projRes.error);
        } else {
          projects = projRes.data || [];
          actualRevenue = projects.reduce((sum, p) => sum + (Number(p.po_amount) || 0), 0);
          costBaseOpportunityIds = projects.map((p) => p.opportunity_id).filter(Boolean);
        }
      }

      setTotalRevenue(actualRevenue);

      // ---------------- CURRENT PERIOD MARGIN ----------------
      let totalMargin = 0;

      if (projects.length > 0 && costBaseOpportunityIds.length > 0) {
        const pipeRes: any = await supabase
          .from("pipeline_items")
          .select("opportunity_id, cost_of_goods, service_costs, other_expenses, status")
          .in("opportunity_id", costBaseOpportunityIds)
          .eq("status", "won");

        if (!pipeRes?.error) {
          const pipelineItemsWithCosts = (pipeRes.data || []).filter((item: any) => {
            const totalCost =
              (Number(item.cost_of_goods) || 0) +
              (Number(item.service_costs) || 0) +
              (Number(item.other_expenses) || 0);
            return totalCost > 0;
          });

          const totalCosts = pipelineItemsWithCosts.reduce((sum, item) => {
            return (
              sum +
              (Number(item.cost_of_goods) || 0) +
              (Number(item.service_costs) || 0) +
              (Number(item.other_expenses) || 0)
            );
          }, 0);

          totalMargin = actualRevenue - totalCosts;
        }
      }

      setTotalMargin(totalMargin);

      // ---------------- PREVIOUS PERIOD ----------------

      let previousProjects: any[] = [];
      let previousRevenue = 0;
      let previousCostBaseOpportunityIds: string[] = [];

      if (opportunityIds.length > 0) {
        const prevProjRes: any = await supabase
          .from("projects")
          .select("id, po_amount, opportunity_id")
          .in("opportunity_id", opportunityIds)
          .gte("po_date", previousStart.toISOString().split("T")[0])
          .lte("po_date", previousEnd.toISOString().split("T")[0]);

        if (!prevProjRes?.error) {
          previousProjects = prevProjRes.data || [];
          previousRevenue = previousProjects.reduce((sum, p) => sum + (Number(p.po_amount) || 0), 0);
          previousCostBaseOpportunityIds = previousProjects
            .map((p) => p.opportunity_id)
            .filter(Boolean);
        }
      }

      setPreviousRevenue(previousRevenue);

      // ---------------- PREVIOUS PERIOD MARGIN ----------------

      let previousTotalMargin = 0;

      if (previousProjects.length > 0 && previousCostBaseOpportunityIds.length > 0) {
        const prevPipeRes: any = await supabase
          .from("pipeline_items")
          .select("opportunity_id, cost_of_goods, service_costs, other_expenses, status")
          .in("opportunity_id", previousCostBaseOpportunityIds)
          .eq("status", "won");

        if (!prevPipeRes?.error) {
          const prevPipelineWithCosts = (prevPipeRes.data || []).filter((item: any) => {
            const totalCost =
              (Number(item.cost_of_goods) || 0) +
              (Number(item.service_costs) || 0) +
              (Number(item.other_expenses) || 0);
            return totalCost > 0;
          });

          const prevTotalCosts = prevPipelineWithCosts.reduce((sum, item) => {
            return (
              sum +
              (Number(item.cost_of_goods) || 0) +
              (Number(item.service_costs) || 0) +
              (Number(item.other_expenses) || 0)
            );
          }, 0);

          previousTotalMargin = previousRevenue - prevTotalCosts;
        }
      }

      setPreviousTotalMargin(previousTotalMargin);

      // ---- Project Ledger Fetch (NEW) ----
      // List projects created in current period for visible users
      const ledgerRes: any = await supabase
        .from("projects")
        .select(
          "id, name, po_number, po_amount, po_date, status, notes, payment_type, cbd_due_date, top_due_date, created_at"
        )
        .in("created_by", visibleUserIds)
        .gte("po_date", startDate.toISOString().split("T")[0])
        .lte("po_date", endDate.toISOString().split("T")[0])
        .order("created_at", { ascending: false });

      if (ledgerRes?.error) {
        console.warn("Project ledger fetch failed:", ledgerRes.error);
        setProjectLedger([]);
      } else {
        const rows: ProjectLedgerRow[] = (ledgerRes?.data || []).map((r: any) => ({
          id: r.id,
          name: r.name,
          po_number: r.po_number ?? null,
          po_amount: r.po_amount ?? 0,
          po_date: r.po_date ?? null,
          status: r.status ?? "active",
          notes: r.notes ?? null,
          payment_type: r.payment_type ?? null,
          cbd_due_date: r.cbd_due_date ?? null,
          top_due_date: r.top_due_date ?? null,
          created_at: r.created_at,
        }));

        setProjectLedger(rows);

        // initialize drafts (only if not already typed)
        setDraftNotes((prev) => {
          const next = { ...prev };
          rows.forEach((p) => {
            if (typeof next[p.id] === "undefined") next[p.id] = p.notes || "";
          });
          return next;
        });
      }

      // Calculate deals closed (won/lost) in scope
      const wonOpps = wonOppsEarly;
      const wonDeals = wonOpps.length;
      const lostDeals =
        (opportunities || []).filter(
          (opp: any) => opp.status === "lost" || opp.stage === "Closed Lost"
        ).length || 0;
      setDealsClosed({ won: wonDeals, lost: lostDeals });

      // Calculate team targets within current period
      let targetsRevenue = 0;
      let targetsMargin = 0;

      const targetRes: any = await supabase
        .from("sales_targets")
        .select("amount, measure, period_start, period_end")
        .in("assigned_to", visibleUserIds)
        .gte("period_start", startDate.toISOString().split("T")[0])
        .lte("period_end", endDate.toISOString().split("T")[0]);

      if (targetRes?.error) console.warn("Error fetching team targets:", targetRes.error);
      (targetRes?.data || []).forEach((t: any) => {
        if (t.measure === "revenue") targetsRevenue += Number(t.amount) || 0;
        if (t.measure === "margin") targetsMargin += Number(t.amount) || 0;
      });

      // Set achievement state
      const revenuePercentage = targetsRevenue > 0 ? (actualRevenue / targetsRevenue) * 100 : 0;
      const marginPercentage = targetsMargin > 0 ? (totalMargin / targetsMargin) * 100 : 0;

      const revenueIncrement =
        previousRevenue > 0 ? ((actualRevenue - previousRevenue) / previousRevenue) * 100 : 0;
      const marginIncrement =
        previousTotalMargin > 0 ? ((totalMargin - previousTotalMargin) / previousTotalMargin) * 100 : 0;

      setAchievement({
        revenue: {
          actual: actualRevenue,
          target: targetsRevenue,
          percentage: revenuePercentage,
          increment: revenueIncrement,
        },
        margin: {
          actual: totalMargin,
          target: targetsMargin,
          percentage: marginPercentage,
          increment: marginIncrement,
        },
      });

      // Deals by stage (based on real pipeline items) for scope
      const PIPELINE_SIMPLE_STAGES = [
        "Prospecting",
        "Qualification",
        "Approach/Discovery",
        "Presentation/POC",
        "Proposal/Negotiation",
        "Closed Won",
        "Closed Lost",
      ];
      const normalizeEffectiveStage = (stage: string | null, status: string | null) => {
        if (status === "won") return "Closed Won";
        if (status === "lost") return "Closed Lost";
        const s = (stage || "Prospecting").replace(/\s*\/\s*/g, "/");
        return PIPELINE_SIMPLE_STAGES.includes(s) ? s : "Prospecting";
      };

      const { data: pipelineItems, error: pipelineError } = await supabase
        .from("pipeline_items")
        .select("amount, status, opportunity:opportunities!opportunity_id(owner_id, stage, status)")
        .in("opportunity_id", opportunityIds);

      const filteredActivePipelineItems = pipelineItems.filter(
        (item) => item.opportunity?.status === "open"
      );

      if (!pipelineError && pipelineItems) {
        const pipelineTotal = filteredActivePipelineItems.reduce(
          (sum: number, item: any) => sum + (item.amount || 0),
          0
        );
        setPipelineValue({ total: pipelineTotal, count: filteredActivePipelineItems.length });

        const map: Record<string, { amount: number; count: number }> = {};
        PIPELINE_SIMPLE_STAGES.forEach((k) => {
          map[k] = { amount: 0, count: 0 };
        });

        pipelineItems.forEach((item: any) => {
          const eff = normalizeEffectiveStage(item.opportunity?.stage || null, item.status || null);
          map[eff].amount += item.amount || 0;
          map[eff].count += 1;
        });

        const stageData = PIPELINE_SIMPLE_STAGES.map((name) => ({
          name,
          amount: map[name].amount,
          count: map[name].count,
        }));
        setDealsByStage(stageData);
      }

      // Fetch activity summary (keep self metrics)
      const { data: activities, error: actError } = await supabase
        .from("sales_activity_v2")
        .select("activity_type")
        .eq("created_by", user.id);
      if (!actError && activities) {
        const activityCounts = activities.reduce(
          (acc: any, activity: any) => {
            if (activity.activity_type === "call") acc.calls++;
            else if (activity.activity_type === "meeting_online") acc.meetings++;
            else if (activity.activity_type === "visit") acc.visits++;
            return acc;
          },
          { calls: 0, meetings: 0, visits: 0 }
        );
        setActivitySummary(activityCounts);
      }

      // Fetch customer insights (new organizations this month)
      const oneMonthAgo = new Date();
      oneMonthAgo.setMonth(oneMonthAgo.getMonth() - 1);
      const { data: newCustomers, error: customerError } = await supabase
        .from("organizations")
        .select("id")
        .eq("type", "customer")
        .gte("created_at", oneMonthAgo.toISOString());
      if (!customerError) {
        setCustomerInsights({ newCustomers: newCustomers?.length || 0 });
      }

      // Create alerts for upcoming close dates
      const upcomingDeals = (opportunities || []).filter((opp: any) => {
        if (!opp.expected_close_date) return false;
        if (opp.status !== "open") return false;

        const closeDate = new Date(opp.expected_close_date);
        const today = new Date();
        const diffDays = Math.ceil((closeDate.getTime() - today.getTime()) / (1000 * 60 * 60 * 24));

        return diffDays >= 0 && diffDays <= 14;
      });
      setAlerts(
        upcomingDeals.map((opp: any) => ({
          message: `Deal closing soon: ${new Date(opp.expected_close_date).toLocaleDateString(
            "en-GB"
          )}`,
          type: "warning",
        }))
      );
    } catch (err) {
      console.error("Error fetching sales summary:", err);
    } finally {
      setLoading(false);
    }
  }, [user, visibleUserIds, startDate, endDate]);

  useEffect(() => {
    fetchAllData();
  }, [user, fetchAllData]);

  const formatCurrency = (amount: number) =>
    new Intl.NumberFormat("id-ID", {
      style: "currency",
      currency: "IDR",
      minimumFractionDigits: 0,
      maximumFractionDigits: 0,
    }).format(amount);

  const renderStatus = (status: string | null) => {
    const s = (status || "active").toLowerCase();
    const variant = s === "completed" ? "default" : s === "cancelled" ? "destructive" : "secondary";
    return (
      <Badge variant={variant as any} className="capitalize">
        {s}
      </Badge>
    );
  };

  return (
    <div className="min-h-screen bg-background p-6">
      {/* Header */}
      <div className="flex items-center justify-between mb-8">
        <h2 className="text-3xl font-bold text-foreground">Sales Summary</h2>
        <div className="flex items-center gap-4">
          {/* Period Selector (Quarter-based) */}
          <div className="flex items-center gap-2">
            <Select value={String(selectedYear)} onValueChange={(v) => setSelectedYear(Number(v))}>
              <SelectTrigger className="h-9 w-[120px]">
                <SelectValue placeholder="Year" />
              </SelectTrigger>
              <SelectContent>
                {yearOptions.map((y) => (
                  <SelectItem key={y} value={String(y)}>
                    {y}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>

            <Select
              value={String(selectedQuarter)}
              onValueChange={(v) => setSelectedQuarter(Number(v))}
            >
              <SelectTrigger className="h-9 w-[90px]">
                <SelectValue placeholder="Quarter" />
              </SelectTrigger>
              <SelectContent>
                {quarterOptions.map((q) => (
                  <SelectItem key={q} value={String(q)}>
                    Q{q}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          <span className="text-muted-foreground">{dateRange}</span>

          <Button className="bg-blue-600 hover:bg-blue-700" onClick={() => setShowAddProjectModal(true)}>
            <Plus className="w-4 h-4 mr-2" />
            Add Project
          </Button>
        </div>
      </div>

      {/* Main Grid */}
      <div className="grid grid-cols-1 lg:grid-cols-3 xl:grid-cols-4 gap-6">
        {/* Total Revenue */}
        <Card className="lg:col-span-1">
          <CardHeader>
            <CardTitle className="text-base font-medium">Total Revenue</CardTitle>
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold mb-2">
              {loading ? "Loading..." : formatCurrency(achievement.revenue.actual)}
            </div>
            <div className="flex items-center text-green-600 text-sm">
              <TrendingUp className="w-4 h-4 mr-1" />
              {achievement.revenue.increment.toFixed(1)}% last period
            </div>
          </CardContent>
        </Card>

        {/* Total Margin */}
        <Card className="lg:col-span-1">
          <CardHeader>
            <CardTitle className="text-base font-medium">Total Margin</CardTitle>
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold mb-2">
              {loading ? "Loading..." : formatCurrency(achievement.margin.actual)}
            </div>
            <div className="flex items-center text-green-600 text-sm">
              <TrendingUp className="w-4 h-4 mr-1" />
              {achievement.margin.increment.toFixed(1)}% last period
            </div>
          </CardContent>
        </Card>

        {/* Deals Closed */}
        <Card className="lg:col-span-1">
          <CardHeader>
            <CardTitle className="text-base font-medium flex items-center gap-2">
              <Target className="w-4 h-4 text-blue-600" />
              Deals Closed
            </CardTitle>
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold mb-2">{dealsClosed.won + dealsClosed.lost}</div>
            <div className="text-sm text-muted-foreground">
              Won {dealsClosed.won} / Lost {dealsClosed.lost}
            </div>
          </CardContent>
        </Card>

        {/* Target Revenue vs Achievement */}
        <Card className="lg:col-span-2">
          <CardHeader>
            <CardTitle className="text-base font-medium">Target Revenue vs Achievement</CardTitle>
          </CardHeader>
          <CardContent>
            <div className="mb-4">
              <Progress value={achievement.revenue.percentage} className="h-3" />
              <div className="flex justify-between mt-2">
                <span className="text-sm">{achievement.revenue.percentage.toFixed(1)}%</span>
              </div>
            </div>
            <div className="flex justify-between text-sm text-muted-foreground">
              <span>Actual: {formatCurrency(achievement.revenue.actual)}</span>
              <span>Target: {formatCurrency(achievement.revenue.target)}</span>
            </div>
          </CardContent>
        </Card>

        {/* Target Margin vs Achievement */}
        <Card className="lg:col-span-2">
          <CardHeader>
            <CardTitle className="text-base font-medium">Target Margin vs Achievement</CardTitle>
          </CardHeader>
          <CardContent>
            <div className="mb-4">
              <Progress value={achievement.margin.percentage} className="h-3" />
              <div className="flex justify-between mt-2">
                <span className="text-sm">{achievement.margin.percentage.toFixed(1)}%</span>
              </div>
            </div>
            <div className="flex justify-between text-sm text-muted-foreground">
              <span>Actual: {formatCurrency(achievement.margin.actual)}</span>
              <span>Target: {formatCurrency(achievement.margin.target)}</span>
            </div>
          </CardContent>
        </Card>

        {/* Pipeline Value */}
        <Card className="lg:col-span-1">
          <CardHeader>
            <CardTitle className="text-base font-medium">Pipeline Value</CardTitle>
          </CardHeader>
          <CardContent>
            <div className="flex items-center gap-2 mb-4">
              <div className="w-8 h-8 bg-blue-100 rounded flex items-center justify-center">
                <span className="text-blue-600 font-bold">{pipelineValue.count}</span>
              </div>
              <span className="text-sm text-muted-foreground">In process</span>
            </div>
            <div className="text-lg font-bold mb-2">{formatCurrency(pipelineValue.total)}</div>
            <div className="text-sm text-muted-foreground">Total Pipeline Value</div>
          </CardContent>
        </Card>

        {/* Deals by Stage (Pipeline) - Simple List */}
        <Card className="lg:col-span-2">
          <CardHeader>
            <CardTitle className="text-base font-medium">Deals by Stage (Pipeline)</CardTitle>
          </CardHeader>
          <CardContent>
            <div className="space-y-2 text-sm">
              {dealsByStage.map((s: any) => (
                <div key={s.name} className="flex items-center justify-between">
                  <span>{s.name}</span>
                  <span>
                    {s.count || 0} deals • {formatCurrency(s.amount || 0)}
                  </span>
                </div>
              ))}
            </div>
          </CardContent>
        </Card>

        {/* Alerts & Warnings */}
        <Card className="lg:col-span-2">
          <CardHeader>
            <CardTitle className="text-base font-medium">Alerts & Warnings</CardTitle>
          </CardHeader>
          <CardContent>
            <div className="space-y-4">
              {alerts.length === 0 ? (
                <div className="flex items-start gap-3 text-muted-foreground">
                  <AlertTriangle className="w-5 h-5 mt-1" />
                  <span className="text-sm">No alerts at the moment.</span>
                </div>
              ) : (
                alerts.map((alert: any, index: number) => (
                  <div key={index} className="flex items-start gap-3">
                    <AlertTriangle className="w-5 h-5 text-orange-500 mt-1" />
                    <div>
                      <span className="text-sm">{alert.message}</span>
                    </div>
                  </div>
                ))
              )}
            </div>
          </CardContent>
        </Card>

        {/* Customer Insights */}
        <Card className="lg:col-span-1">
          <CardHeader>
            <CardTitle className="text-base font-medium">Customer Insights</CardTitle>
          </CardHeader>
          <CardContent>
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Users className="w-4 h-4 text-blue-600" />
                <span className="text-sm">New Customers</span>
              </div>
              <span className="font-bold text-lg">{customerInsights.newCustomers}</span>
            </div>
            <Button variant="outline" size="sm" className="mt-4 w-full" onClick={() => navigate("/customers")}>
              Details
            </Button>
          </CardContent>
        </Card>

        {/* Activity Summary */}
        <Card className="lg:col-span-1">
          <CardHeader>
            <CardTitle className="text-base font-medium">Activity Summary</CardTitle>
          </CardHeader>
          <CardContent>
            <div className="space-y-4">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <Phone className="w-4 h-4" />
                  <span className="text-sm">Calls</span>
                </div>
                <div className="flex items-center gap-2">
                  <Progress value={Math.min((activitySummary.calls / 50) * 100, 100)} className="w-16 h-2" />
                  <span className="text-sm font-medium">{activitySummary.calls}</span>
                </div>
              </div>

              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <Video className="w-4 h-4" />
                  <span className="text-sm">Meetings</span>
                </div>
                <div className="flex items-center gap-2">
                  <Progress value={Math.min((activitySummary.meetings / 50) * 100, 100)} className="w-16 h-2" />
                  <span className="text-sm font-medium">{activitySummary.meetings}</span>
                </div>
              </div>

              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <Building className="w-4 h-4" />
                  <span className="text-sm">Visits</span>
                </div>
                <div className="flex items-center gap-2">
                  <Progress value={Math.min((activitySummary.visits / 50) * 100, 100)} className="w-16 h-2" />
                  <span className="text-sm font-medium">{activitySummary.visits}</span>
                </div>
              </div>
            </div>
          </CardContent>
        </Card>
      </div>

      {/* Project Ledger / List (NEW) */}
      <div className="mt-6">
        <Card>
          <CardHeader className="flex flex-row items-center justify-between">
            <CardTitle className="text-base font-medium">Project Ledger</CardTitle>
            <Button variant="outline" size="sm" onClick={fetchAllData} disabled={loading}>
              Refresh
            </Button>
          </CardHeader>
          <CardContent>
            {loading ? (
              <div className="text-sm text-muted-foreground">Loading...</div>
            ) : projectLedger.length === 0 ? (
              <div className="text-sm text-muted-foreground">No projects found in this period.</div>
            ) : (
              <div className="w-full overflow-x-auto">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead className="min-w-[180px]">Name</TableHead>
                      <TableHead className="min-w-[140px]">PO Number</TableHead>
                      <TableHead className="min-w-[160px]">PO Amount</TableHead>
                      <TableHead className="min-w-[140px]">PO Due Date</TableHead>
                      <TableHead className="min-w-[120px]">Status</TableHead>
                      <TableHead className="min-w-[320px]">Notes</TableHead>
                      <TableHead className="w-[120px]"></TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {projectLedger.map((p) => {
                      const due = getProjectDueDate(p);
                      const isSaving = !!savingNotes[p.id];
                      const currentDraft = draftNotes[p.id] ?? (p.notes || "");
                      const changed = (currentDraft || "") !== (p.notes || "");
                      return (
                        <TableRow key={p.id}>
                          <TableCell className="font-medium">{p.name}</TableCell>
                          <TableCell>{p.po_number || "-"}</TableCell>
                          <TableCell>{formatCurrency(Number(p.po_amount) || 0)}</TableCell>
                          <TableCell>{formatDate(due)}</TableCell>
                          <TableCell>{renderStatus(p.status)}</TableCell>
                          <TableCell>
                            <Textarea
                              value={currentDraft}
                              onChange={(e) =>
                                setDraftNotes((prev) => ({
                                  ...prev,
                                  [p.id]: e.target.value,
                                }))
                              }
                              className="min-h-[44px]"
                              placeholder="Add notes..."
                            />
                          </TableCell>
                          <TableCell className="text-right">
                            <Button
                              size="sm"
                              onClick={() => updateProjectNotes(p.id)}
                              disabled={isSaving || !changed}
                            >
                              {isSaving ? "Saving..." : "Save"}
                            </Button>
                          </TableCell>
                        </TableRow>
                      );
                    })}
                  </TableBody>
                </Table>
              </div>
            )}
          </CardContent>
        </Card>
      </div>

      <AddProjectModal
        open={showAddProjectModal}
        onOpenChange={setShowAddProjectModal}
        onSuccess={fetchAllData}
      />
    </div>
  );
};

export default SalesSummary;

function formatDateRange(startDate: Date, endDate: Date): string {
  const options: Intl.DateTimeFormatOptions = {
    month: "short",
    day: "numeric",
  };

  const start = startDate.toLocaleDateString("en-US", options);
  const end = endDate.toLocaleDateString("en-US", options);

  const year = endDate.getFullYear();

  return `${start} - ${end}, ${year}`;
}

function getQuarterDateRange(year: number, quarter: number): { startDate: Date; endDate: Date } {
  const q = Math.min(4, Math.max(1, Number(quarter) || 1));
  const startMonth = (q - 1) * 3; // 0,3,6,9
  const startDate = new Date(year, startMonth, 1);
  // last day of quarter: month startMonth+3, day 0 => last day of previous month
  const endDate = new Date(year, startMonth + 3, 0);
  return { startDate, endDate };
}
