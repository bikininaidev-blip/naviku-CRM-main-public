import { useEffect, useMemo, useRef, useState, useCallback } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { toast } from "sonner";
import {
  DollarSign,
  Users,
  TrendingUp,
  Target,
  Plus,
  FileText,
  Calendar,
  CheckCircle,
  XCircle,
} from "lucide-react";

import { supabase } from "@/integrations/supabase/client";
import { useProfile, getVisibleUserIds } from "@/hooks/useProfile";
import { RoleBadge } from "@/components/RoleBadge";

import AddOpportunityModal from "@/components/modals/AddOpportunityModal";
import { NextStepModal } from "@/components/modals/NextStepModal";
import { MarkLostModal } from "@/components/modals/MarkLostModal";
import OpportunityDetailModal from "@/components/modals/OpportunityDetailModal";
import { DelayModal } from "@/components/modals/DelayModal";

import { StageProgressBar } from "@/components/stages/StageProgressBar";
import { StageChip } from "@/components/stages/StageChip";

import {
  formatCurrency,
  STAGE_PROBABILITIES,
  STAGE_PERFORMANCE_RULES,
  computeCumulativePerformanceScore,
  computePipelineHealth,
} from "@/lib/constants";

interface PipelineItem {
  id: string;
  opportunity_name: string;
  customer_name: string;
  amount: number | null;
  currency: string;
  status: string;
  expected_close_date: string | null;
  next_step_title?: string | null;
  next_step_due_date?: string | null;
  probability: number | null;
  created_at: string;
  opportunity_id: string;
  quotation_no: string | null;
  cost_of_goods: number | null;
  service_costs: number | null;
  other_expenses: number | null;
  stage: string;
  stage_entered_at: string | null;
  days_in_stage: number;
  is_overdue: boolean;
}

const PIPELINE_STAGES = [
  { key: "Prospecting", name: "Prospecting (10%)", color: "bg-slate-500", description: "Initial contact and research", points: 10 },
  { key: "Qualification", name: "Qualification (10%)", color: "bg-blue-500", description: "Needs assessment and qualification", points: 10 },
  { key: "Approach/Discovery", name: "Discovery (20%)", color: "bg-cyan-500", description: "Discovery and solution mapping", points: 20 },
  { key: "Presentation/POC", name: "Presentation/POC (20%)", color: "bg-indigo-500", description: "Proof of concept and presentation", points: 20 },
  { key: "Negotiation", name: "Negotiation (20%)", color: "bg-purple-500", description: "Commercial terms sent, decision date confirmed", points: 20 },
  { key: "Closed Won", name: "Closed Won (20)", color: "bg-green-500", description: "Opportunity won - earns 20 points", points: 20 },
  { key: "Closed Lost", name: "Closed Lost (0)", color: "bg-red-500", description: "Opportunity lost - earns 0 points", points: 0 },
];

function normalizeStageName(name: string) {
  const lower = (name || "").trim().toLowerCase();
  switch (lower) {
    case "prospecting":
      return "Prospecting";
    case "qualification":
      return "Qualification";
    case "discovery":
    case "approach/discovery":
      return "Approach/Discovery";
    case "presentation / poc":
    case "presentation/poc":
      return "Presentation/POC";
    case "proposal / negotiation":
    case "proposal/negotiation":
    case "negotiation":
      return "Negotiation";
    case "closed won":
      return "Closed Won";
    case "closed lost":
      return "Closed Lost";
    default:
      return "Prospecting";
  }
}

function formatDateID(dateStr?: string | null) {
  if (!dateStr) return "";
  const d = new Date(dateStr);
  if (Number.isNaN(d.getTime())) return "";
  return d.toLocaleDateString("id-ID", { day: "2-digit", month: "short", year: "numeric" });
}

function getNextStepStatus(dueDate: string | null) {
  if (!dueDate) return null;
  const today = new Date();
  const due = new Date(dueDate);
  const diffTime = due.getTime() - today.getTime();
  const diffDays = Math.ceil(diffTime / (1000 * 60 * 60 * 24));

  if (diffDays < 0) return { status: "overdue" as const, days: Math.abs(diffDays) };
  if (diffDays === 0) return { status: "today" as const, days: 0 };
  if (diffDays <= 3) return { status: "due_soon" as const, days: diffDays };
  return { status: "future" as const, days: diffDays };
}

export default function Pipeline() {
  const { profile: userProfile, loading: profileLoading } = useProfile();

  const [loading, setLoading] = useState(true);

  const [visibleUserIds, setVisibleUserIds] = useState<string[]>([]);
  const [visibleOpportunities, setVisibleOpportunities] = useState<string[]>([]);
  const [pipelineItems, setPipelineItems] = useState<PipelineItem[]>([]);
  const [health, setHealth] = useState(0);

  const [showAddOpportunityModal, setShowAddOpportunityModal] = useState(false);
  const [lostModalOpen, setLostModalOpen] = useState(false);
  const [selectedPipelineItem, setSelectedPipelineItem] = useState<PipelineItem | null>(null);

  const [showDetailModal, setShowDetailModal] = useState(false);
  const [selectedOpportunityId, setSelectedOpportunityId] = useState<string>("");

  // For cancelling stale async results
  const reqIdRef = useRef(0);

  const loadVisibility = useCallback(async () => {
    if (!userProfile) return { ids: [] as string[], oppIds: [] as string[] };

    const reqId = ++reqIdRef.current;

    const ids = (await getVisibleUserIds(userProfile)).filter(Boolean);

    // If component moved on, ignore
    if (reqId !== reqIdRef.current) return { ids: [] as string[], oppIds: [] as string[] };

    setVisibleUserIds(ids);

    // If no visible users, no opportunities. Mark loaded.
    if (ids.length === 0) {
      setVisibleOpportunities([]);
      return { ids, oppIds: [] as string[] };
    }

    const { data, error } = await supabase
      .from("opportunities")
      .select("id")
      .in("owner_id", ids);

    if (reqId !== reqIdRef.current) return { ids: [] as string[], oppIds: [] as string[] };

    if (error) {
      console.error("Failed to fetch opportunities for visible user IDs", error);
      // treat as empty, but still allow page to render
      setVisibleOpportunities([]);
      return { ids, oppIds: [] as string[] };
    }

    const oppIds = (data || []).map((x: any) => x.id).filter(Boolean);
    setVisibleOpportunities(oppIds);
    return { ids, oppIds };
  }, [userProfile]);

  const loadPipeline = useCallback(async (oppIds: string[]) => {
    const reqId = ++reqIdRef.current;

    setLoading(true);
    try {
      // ✅ IMPORTANT: empty oppIds is a valid loaded state
      if (!oppIds || oppIds.length === 0) {
        setPipelineItems([]);
        setHealth(0);
        return;
      }

      // Load pipeline_items with nested opportunity fields
      const { data, error } = await supabase
        .from("pipeline_items")
        .select(
          `
          *,
          opportunity:opportunities!id(
            name,
            owner_id,
            stage,
            stage_entered_at,
            next_step_title,
            next_step_due_date,
            customer:organizations!customer_id(name)
          )
        `
        )
        .in("opportunity_id", oppIds)
        .order("created_at", { ascending: false });

      if (reqId !== reqIdRef.current) return;

      if (error) throw error;

      const opportunityIds = (data || []).map((item: any) => item.opportunity_id).filter(Boolean);

      // metrics (optional)
      const { data: metricsData } = await supabase
        .from("opportunity_stage_metrics")
        .select("id, days_in_stage, is_overdue")
        .in("id", opportunityIds);

      if (reqId !== reqIdRef.current) return;

      const metricsMap = new Map((metricsData || []).map((m: any) => [m.id, m]));

      // fallback core opportunity fields (if nested join is missing)
      const { data: oppFallbackData } = await supabase
        .from("opportunities")
        .select("id, name, stage, stage_entered_at, next_step_title, next_step_due_date")
        .in("id", opportunityIds);

      if (reqId !== reqIdRef.current) return;

      const namesMap = new Map((oppFallbackData || []).map((n: any) => [n.id, n.name]));
      const stagesMap = new Map((oppFallbackData || []).map((n: any) => [n.id, n.stage]));
      const stageEnteredAtMap = new Map((oppFallbackData || []).map((n: any) => [n.id, n.stage_entered_at]));
      const nextStepTitleMap = new Map((oppFallbackData || []).map((n: any) => [n.id, n.next_step_title]));
      const nextStepDueDateMap = new Map((oppFallbackData || []).map((n: any) => [n.id, n.next_step_due_date]));

      const mapped: PipelineItem[] = (data || []).map((item: any) => {
        const metrics = metricsMap.get(item.opportunity_id);
        const rawName: string | undefined = item.opportunity?.name;
        const fallbackName: string | undefined = namesMap.get(item.opportunity_id);
        const normalizedName = rawName?.trim() || fallbackName?.trim() || "[No Name]";

        const stageRaw = item.opportunity?.stage ?? stagesMap.get(item.opportunity_id) ?? "Prospecting";

        return {
          id: item.id,
          opportunity_name: normalizedName,
          customer_name: item.opportunity?.customer?.name || "Unknown Customer",
          amount: item.amount,
          currency: item.currency || "IDR",
          status: item.status || "negotiation",
          expected_close_date: item.expected_close_date,
          next_step_title: item.opportunity?.next_step_title ?? nextStepTitleMap.get(item.opportunity_id) ?? null,
          next_step_due_date: item.opportunity?.next_step_due_date ?? nextStepDueDateMap.get(item.opportunity_id) ?? null,
          probability: item.probability || 0,
          created_at: item.created_at,
          opportunity_id: item.opportunity_id,
          quotation_no: item.quotation_no,
          cost_of_goods: item.cost_of_goods,
          service_costs: item.service_costs,
          other_expenses: item.other_expenses,
          stage: normalizeStageName(stageRaw),
          stage_entered_at: item.opportunity?.stage_entered_at ?? stageEnteredAtMap.get(item.opportunity_id) ?? null,
          days_in_stage: metrics?.days_in_stage || 0,
          is_overdue: metrics?.is_overdue || false,
        };
      });

      setPipelineItems(mapped);
      setHealth(computePipelineHealth(mapped));
    } catch (e: any) {
      console.error("Error fetching pipeline items:", e);
      toast.error("Failed to load pipeline items");
      setPipelineItems([]);
      setHealth(0);
    } finally {
      if (reqIdRef.current === reqId) setLoading(false);
      else setLoading(false);
    }
  }, []);

  // Orchestrate loading
  useEffect(() => {
    let mounted = true;

    const run = async () => {
      if (!userProfile) return;
      setLoading(true);

      const { oppIds } = await loadVisibility();
      if (!mounted) return;

      await loadPipeline(oppIds);
    };

    if (userProfile) run();
    return () => {
      mounted = false;
    };
  }, [userProfile, loadVisibility, loadPipeline]);

  const stageGroups = useMemo(() => {
    const groups: Record<string, PipelineItem[]> = {};
    for (const st of PIPELINE_STAGES) {
      groups[st.key] = pipelineItems.filter((item) => {
        if (item.stage === st.key) return true;
        if (st.key === "Closed Won" && item.status === "won") return true;
        if (st.key === "Closed Lost" && item.status === "lost") return true;
        return false;
      });
    }
    return groups;
  }, [pipelineItems]);

  const totalValue = useMemo(
    () =>
      pipelineItems
        .filter((i) => i.stage !== "Closed Won" && i.stage !== "Closed Lost")
        .reduce((sum, i) => sum + (i.amount || 0), 0),
    [pipelineItems]
  );

  const activeDeals = useMemo(
    () => pipelineItems.filter((i) => !["Closed Won", "Closed Lost"].includes(i.stage)).length,
    [pipelineItems]
  );

  const won = stageGroups["Closed Won"] || [];
  const lost = stageGroups["Closed Lost"] || [];
  const winRate = won.length + lost.length > 0 ? Math.round((won.length / (won.length + lost.length)) * 100) : 0;

  const openDetailModal = (opportunityId: string) => {
    setSelectedOpportunityId(opportunityId);
    setShowDetailModal(true);
  };

  const openLostModal = (pipelineItem: PipelineItem) => {
    setSelectedPipelineItem(pipelineItem);
    setLostModalOpen(true);
  };

  const markAsWon = async (opportunityId: string) => {
    try {
      const { error: oppError } = await supabase
        .from("opportunities")
        .update({
          status: "won",
          stage: "Closed Won",
          expected_close_date: new Date().toISOString().split("T")[0],
          probability: 100,
          updated_at: new Date().toISOString(),
        })
        .eq("id", opportunityId);

      if (oppError) throw oppError;

      const { error: pipelineError } = await supabase
        .from("pipeline_items")
        .update({ status: "won" })
        .eq("opportunity_id", opportunityId);

      if (pipelineError) throw pipelineError;

      toast.success("Pipeline item marked as won! 🎉");

      // refresh
      const { oppIds } = await loadVisibility();
      await loadPipeline(oppIds);
    } catch (e: any) {
      console.error("Error marking opportunity as won:", e);
      toast.error("Failed to mark opportunity as won");
    }
  };

  const renderPipelineItemCard = (item: PipelineItem, stageKey: string) => {
    const nextStepStatus = getNextStepStatus(item.next_step_due_date || null);
    const perfScore = computeCumulativePerformanceScore({
      stage: item.stage,
      days_in_stage: item.days_in_stage,
      stage_entered_at: item.stage_entered_at,
      created_at: item.created_at,
    });

    return (
      <Card key={item.id} className="mb-3 hover:shadow-md transition-shadow">
        <CardContent className="p-4">
          <div className="flex justify-between items-start mb-2">
            <h4 className="font-semibold text-sm truncate">{item.opportunity_name}</h4>
            <div className="flex items-center gap-1">
              <Badge variant="outline" className="text-xs bg-amber-50 text-amber-700 border-amber-200">
                Perf {perfScore}
              </Badge>
              <Badge variant="outline" className="bg-primary/10 text-primary border-primary/20">
                {Math.round(((STAGE_PROBABILITIES[item.stage] || 0) * 100))}%
              </Badge>
            </div>
          </div>

          <div className="text-lg font-bold text-primary mb-2">{formatCurrency(item.amount || 0)}</div>

          <div className="mb-3">
            <StageChip stage={item.stage} daysInStage={item.days_in_stage} isOverdue={item.is_overdue} />
          </div>

          <div className="mb-3">
            <StageProgressBar
              currentStage={item.stage}
              stageEnteredAt={item.stage_entered_at}
              daysInStage={item.days_in_stage}
              isOverdue={item.is_overdue}
            />
          </div>

          <div className="flex flex-wrap gap-1 mb-3">
            {nextStepStatus && (
              <Badge
                variant={nextStepStatus.status === "overdue" ? "destructive" : "secondary"}
                className={`text-xs ${
                  nextStepStatus.status === "overdue"
                    ? "bg-red-100 text-red-800"
                    : nextStepStatus.status === "today"
                    ? "bg-yellow-100 text-yellow-800"
                    : nextStepStatus.status === "due_soon"
                    ? "bg-blue-100 text-blue-800"
                    : "bg-gray-100 text-gray-800"
                }`}
              >
                <Calendar className="w-3 h-3 mr-1" />
                {`Due date ${formatDateID(item.next_step_due_date)}`}
              </Badge>
            )}

            <Badge variant="outline" className="text-xs">
              {item.currency}
            </Badge>
          </div>

          {item.next_step_title && item.next_step_title.toLowerCase().startsWith("delay:") && (
            <p className="text-xs text-amber-700 mb-2">{item.next_step_title}</p>
          )}

          {item.customer_name && <p className="text-xs text-muted-foreground mb-2">{item.customer_name}</p>}

          {item.quotation_no && (
            <p className="text-xs text-muted-foreground mb-3 italic">Quote: {item.quotation_no}</p>
          )}

          {(item.cost_of_goods || item.service_costs || item.other_expenses) && (
            <div className="text-xs text-muted-foreground mb-3">
              <div>COGS: {formatCurrency(item.cost_of_goods || 0)}</div>
              <div>Service: {formatCurrency(item.service_costs || 0)}</div>
              <div>Other: {formatCurrency(item.other_expenses || 0)}</div>
            </div>
          )}

          {stageKey !== "Closed Won" && stageKey !== "Closed Lost" && (
            <div className="flex gap-2 mb-2">
              <Button
                size="sm"
                variant="outline"
                className="text-xs text-green-700 hover:bg-green-50 border-green-200"
                onClick={() => markAsWon(item.opportunity_id)}
              >
                <CheckCircle className="w-3 h-3 mr-1" />
                Won
              </Button>

              <Button
                size="sm"
                variant="outline"
                className="text-xs text-red-700 hover:bg-red-50 border-red-200"
                onClick={() => openLostModal(item)}
              >
                <XCircle className="w-3 h-3 mr-1" />
                Lost
              </Button>
            </div>
          )}

          <div className="flex justify-start gap-2">
            {stageKey !== "Closed Won" && stageKey !== "Closed Lost" && (
              <>
                <DelayModal
                  opportunityId={item.opportunity_id}
                  currentReason={item.next_step_title}
                  currentDueDate={item.next_step_due_date || undefined}
                  onSuccess={async () => {
                    const { oppIds } = await loadVisibility();
                    await loadPipeline(oppIds);
                  }}
                />
                <NextStepModal
                  opportunityId={item.opportunity_id}
                  opportunityName={item.opportunity_name}
                  currentNextStep={undefined}
                  currentDueDate={item.next_step_due_date || undefined}
                  onSuccess={async () => {
                    const { oppIds } = await loadVisibility();
                    await loadPipeline(oppIds);
                  }}
                />
              </>
            )}

            <Button
              size="sm"
              variant="outline"
              className="text-xs text-blue-700 hover:bg-blue-50 border-blue-200"
              onClick={() => openDetailModal(item.opportunity_id)}
            >
              <FileText className="w-3 h-3 mr-1" />
              Detail
            </Button>
          </div>
        </CardContent>
      </Card>
    );
  };

  // Loading skeleton
  if (loading || profileLoading) {
    return (
      <div className="space-y-6">
        <div className="flex items-center justify-between">
          <Skeleton className="h-8 w-48" />
          <Skeleton className="h-10 w-32" />
        </div>
        <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
          {[...Array(4)].map((_, i) => (
            <Skeleton key={i} className="h-32" />
          ))}
        </div>
        <Skeleton className="h-96 w-full" />
      </div>
    );
  }

  if (!userProfile) {
    return (
      <Card>
        <CardContent className="p-6">
          <p className="text-muted-foreground">Unable to load user profile</p>
        </CardContent>
      </Card>
    );
  }

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-3">
          <h1 className="text-3xl font-bold text-foreground">Pipeline</h1>
          <RoleBadge role={userProfile.role as any} />
        </div>
        <Button onClick={() => setShowAddOpportunityModal(true)}>
          <Plus className="w-4 h-4 mr-2" />
          Add Opportunity
        </Button>
      </div>

      {/* KPI Cards */}
      <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
        <Card>
          <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
            <CardTitle className="text-sm font-medium">Total Pipeline</CardTitle>
            <DollarSign className="h-4 w-4 text-muted-foreground" />
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold">{formatCurrency(totalValue)}</div>
            <p className="text-xs text-muted-foreground">{pipelineItems.length} pipeline items</p>
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
            <CardTitle className="text-sm font-medium">Active Deals</CardTitle>
            <Users className="h-4 w-4 text-muted-foreground" />
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold">{activeDeals}</div>
            <p className="text-xs text-muted-foreground">Open opportunities</p>
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
            <CardTitle className="text-sm font-medium">Conversion Rate</CardTitle>
            <TrendingUp className="h-4 w-4 text-muted-foreground" />
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold">{winRate}%</div>
            <p className="text-xs text-muted-foreground">
              {won.length} won of {won.length + lost.length} closed
            </p>
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
            <CardTitle className="text-sm font-medium">Pipeline Health</CardTitle>
            <Target className="h-4 w-4 text-muted-foreground" />
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold">{health >= 1 ? ">100%" : `${(health * 100).toFixed(2)}%`}</div>
            <p className="text-xs text-muted-foreground">Active stages</p>
          </CardContent>
        </Card>
      </div>

      {/* Pipeline Board */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        {PIPELINE_STAGES.map((stage) => {
          const stageOpportunities = stageGroups[stage.key] || [];
          const stageValue = stageOpportunities.reduce((sum, opp) => sum + (opp.amount || 0), 0);

          return (
            <Card key={stage.key} className="h-fit">
              <CardHeader className="pb-3">
                <div className="flex items-center justify-between">
                  <CardTitle className="text-sm font-medium flex items-center gap-2">
                    <div className={`w-3 h-3 rounded-full ${stage.color}`} />
                    {stage.name}
                  </CardTitle>
                  <Badge variant="secondary" className="text-xs">
                    {stageOpportunities.length}
                  </Badge>
                </div>
                <div className="text-sm text-muted-foreground mb-2">{formatCurrency(stageValue)}</div>
                <div className="text-xs text-muted-foreground">
                  {stage.description} — earns {STAGE_PERFORMANCE_RULES[stage.key]?.points ?? stage.points} points
                </div>
              </CardHeader>
              <CardContent className="pt-0">
                <div className="space-y-3 max-h-96 overflow-y-auto">
                  {stageOpportunities.length === 0 ? (
                    <p className="text-sm text-muted-foreground text-center py-4">No opportunities in this stage</p>
                  ) : (
                    stageOpportunities.map((item) => renderPipelineItemCard(item, stage.key))
                  )}
                </div>
              </CardContent>
            </Card>
          );
        })}
      </div>

      {/* Modals */}
      <AddOpportunityModal
        isOpen={showAddOpportunityModal}
        onClose={() => setShowAddOpportunityModal(false)}
        onAddOpportunity={async () => {
          const { oppIds } = await loadVisibility();
          await loadPipeline(oppIds);
          setShowAddOpportunityModal(false);
        }}
      />

      {selectedPipelineItem && (
        <MarkLostModal
          open={lostModalOpen}
          onOpenChange={setLostModalOpen}
          opportunityId={selectedPipelineItem.opportunity_id}
          opportunityName={selectedPipelineItem.opportunity_name}
          onSuccess={async () => {
            const { oppIds } = await loadVisibility();
            await loadPipeline(oppIds);
          }}
        />
      )}

      <OpportunityDetailModal
        isOpen={showDetailModal}
        onClose={() => setShowDetailModal(false)}
        opportunityId={selectedOpportunityId}
      />
    </div>
  );
}
