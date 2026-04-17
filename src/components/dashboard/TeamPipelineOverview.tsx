import { useState, useEffect } from "react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Progress } from "@/components/ui/progress";
import { ArrowRight, TrendingUp, Eye } from "lucide-react";
import { useNavigate } from "react-router-dom";
import { useCurrencyFormatter } from '@/hooks/useCurrencyFormatter';
import { useProfile } from "@/hooks/useProfile";
import { supabase } from "@/integrations/supabase/client";

interface DivisionPipelineOverviewProps {
  selectedManager: string; // "all" or user_id (uuid)
  startDate: Date;
  endDate: Date;
}


interface PipelineStage {
  name: string;
  count: number;
  value: number;
  color: string;
  percentage: number;
  is_terminal: boolean;
  terminal_type: "won" | "lost" | null;
}


type PipelineStageRow = {
  id: string;
  name: string;
  key: string | null;
  sort_order: number;
  is_won: boolean;
  is_lost: boolean;
  is_active: boolean;
};

const stageIdentityVariants = (s: PipelineStageRow) => {
  const out = new Set<string>();
  if (s.name) out.add(s.name.trim().toLowerCase());
  if (s.key) out.add(s.key.trim().toLowerCase());
  return out;
};


const STAGE_COLORS: Record<string, string> = {
  'Qualification': 'bg-blue-500',
  'Needs Analysis': 'bg-purple-500',
  'Proposal': 'bg-yellow-500',
  'Negotiation': 'bg-orange-500',
  'Closed Won': 'bg-green-500',
  'Won': 'bg-green-500',
  'Closed Lost': 'bg-red-500',
  'Lost': 'bg-red-500',
};

export function TeamPipelineOverview({ selectedManager, startDate, endDate }: DivisionPipelineOverviewProps) {
  const navigate = useNavigate();
  const { formatCurrency } = useCurrencyFormatter();
  const { profile } = useProfile();
  const [pipelineData, setPipelineData] = useState<PipelineStage[]>([]);
  const [totalValue, setTotalValue] = useState(0);
  const [loading, setLoading] = useState(true);
  const [needPO, setNeedPO] = useState(0);


  const wonStage = pipelineData.find(s => s.terminal_type === "won");
  const activeDeals = pipelineData.reduce((sum, s) => !s.is_terminal ? sum + s.count : sum, 0);
  const totalDeals = pipelineData.reduce((sum, s) => sum + s.count, 0);
  const wonDeals = wonStage?.count || 0;
  const wonValue = wonStage?.value || 0;
  

  useEffect(() => {
    const fetchSubtreeUserIds = async (rootUserId: string) => {
      const seen = new Set<string>();
      let frontier: string[] = [rootUserId];
      seen.add(rootUserId);

      // BFS down company_hierarchy
      while (frontier.length > 0) {
        // chunk to avoid supabase IN limits
        const chunk = frontier.slice(0, 100);
        frontier = frontier.slice(100);

        const { data, error } = await supabase
          .from("company_hierarchy")
          .select("user_id")
          .in("manager_id", chunk);

        if (error) throw error;

        const children = (data ?? [])
          .map((r: any) => r.user_id)
          .filter(Boolean);

        for (const uid of children) {
          if (!seen.has(uid)) {
            seen.add(uid);
            frontier.push(uid);
          }
        }
      }

      return Array.from(seen);
    };

    const fetchPipelineData = async () => {
      if (!profile?.user_id) {
        setPipelineData([]);
        setTotalValue(0);
        setLoading(false);
        return;
      }

      try {
        setLoading(true);

        // 1) Compute "who I can see" (my full subtree)
        const myVisibleUserIds = await fetchSubtreeUserIds(profile.user_id);

        // 2) Resolve selected root
        const rootId = selectedManager === "all" ? profile.user_id : selectedManager;

        // 3) Security: selected manager must be inside my visibility tree
        if (!myVisibleUserIds.includes(rootId)) {
          setPipelineData([]);
          setTotalValue(0);
          return;
        }

        // 4) Compute visible users under the selected manager (selected subtree)
        const ownerUserIds = await fetchSubtreeUserIds(rootId);

        if (ownerUserIds.length === 0) {
          setPipelineData([]);
          setTotalValue(0);
          return;
        }

        // 5) Fetch opportunities filtered by owner_id + created_at range
        const { data: opportunities, error } = await supabase
          .from("opportunities")
          .select("id, amount, stage, status, is_won, is_closed, created_at, owner_id")
          .in("owner_id", ownerUserIds)
          .gte("created_at", startDate.toISOString())
          .lt("created_at", endDate.toISOString())
          .neq("status", "archived");

        if (error) throw error;

        // Fetch pipeline stages order (DB-driven)
        const { data: stageRows, error: stageErr } = await supabase
          .from("pipeline_stages")
          .select("id, name, key, sort_order, is_won, is_lost, is_active")
          .eq("is_active", true)
          .order("sort_order", { ascending: true });

        if (stageErr) throw stageErr;

        const stagesFromDb = (stageRows ?? []) as PipelineStageRow[];

        // Build order + terminal sets based on BOTH name and key
        const orderMap = new Map<string, number>();
        const wonSet = new Set<string>();
        const lostSet = new Set<string>();

        for (const s of stagesFromDb) {
          for (const v of stageIdentityVariants(s)) {
            orderMap.set(v, s.sort_order);
            if (s.is_won) wonSet.add(v);
            if (s.is_lost) lostSet.add(v);
          }
        }

        const stageMap = new Map<string, { count: number; value: number }>();
        let total = 0;

        (opportunities || []).forEach((opp: any) => {
          const rawStage = (opp.stage || "Unknown") as string;
          const stageName = rawStage.trim(); // keep display label stable
          const amount = Number(opp.amount) || 0;

          if (!stageMap.has(stageName)) stageMap.set(stageName, { count: 0, value: 0 });

          const s = stageMap.get(stageName)!;
          s.count += 1;
          s.value += amount;
          total += amount;
        });

        const normalize = (v: string) => v.trim().toLowerCase();

        const totalCount = opportunities?.length || 0;

        const wonCount =
          (opportunities || []).filter((o: any) => {
            const st = normalize(o.stage || "");
            return wonSet.has(st); // DB-driven won definition
          }).length;

        const stages = Array.from(stageMap.entries()).map(([name, data]) => {
          const n = normalize(name);
          const terminalType = wonSet.has(n) ? "won" : lostSet.has(n) ? "lost" : null;
          const isTerminal = terminalType !== null;

          // same behavior as before: terminal uses won/total, non-terminal uses stage count/total
          const percentage = isTerminal
            ? (wonCount / Math.max(totalCount, 1)) * 100
            : (data.count / Math.max(totalCount, 1)) * 100;

          return {
            name,
            count: data.count,
            value: data.value,
            color: STAGE_COLORS[name] || STAGE_COLORS[name.trim()] || "bg-gray-500",
            percentage: Math.round(percentage),
            is_terminal: isTerminal,
            terminal_type: terminalType,
            _sort: orderMap.get(n) ?? 9999, // unknown stages go last
          };
        });

        // Sort by DB-defined sort_order, then alphabetically for ties (e.g. sort_order 6 has Won/Lost)
        const sortedStages = stages.sort((a, b) => {
          if (a._sort !== b._sort) return a._sort - b._sort;
          return a.name.localeCompare(b.name);
        });

        //Creating NEED PO data by comparing Won Opporutinies with actual projects exist
        const chunkArray = <T,>(arr: T[], size = 1000) => {
          const out: T[][] = [];
          for (let i = 0; i < arr.length; i += size) out.push(arr.slice(i, i + size));
          return out;
        };

        // 1) Identify WON opportunities (DB-driven wonSet OR is_won flag)
        const wonOppIds = (opportunities || [])
          .filter((o: any) => o?.is_won === true || wonSet.has(normalize(o?.stage || "")))
          .map((o: any) => o.id)
          .filter(Boolean);

        if (wonOppIds.length === 0) {
          setNeedPO(0);
        } else {
          // 2) Fetch projects that already exist for those opportunities
          const projectOppIds = new Set<string>();

          for (const chunk of chunkArray(wonOppIds, 1000)) {
            const { data: projects, error: pErr } = await supabase
              .from("projects")
              .select("opportunity_id")
              .in("opportunity_id", chunk);

            if (pErr) throw pErr;

            (projects || []).forEach((p: any) => {
              if (p?.opportunity_id) projectOppIds.add(p.opportunity_id);
            });
          }

          // 3) Need PO = won opps that don't exist in projects
          setNeedPO(Math.max(wonOppIds.length - projectOppIds.size, 0));
        }


        setPipelineData(sortedStages.map(({ _sort, ...rest }) => rest));
        setTotalValue(total);
      } catch (e) {
        console.error("Error fetching pipeline data:", e);
        setPipelineData([]);
        setTotalValue(0);
      } finally {
        setLoading(false);
      }
    };

    fetchPipelineData();
  }, [
    profile?.user_id,
    selectedManager,
    startDate?.getTime(),
    endDate?.getTime(),
  ]);

  return (
    <Card>
      <CardHeader>
        <div className="flex items-center justify-between">
          <div>
            <CardTitle className="flex items-center gap-2">
              <TrendingUp className="h-5 w-5 text-primary" />
              Sales Pipeline Overview
            </CardTitle>
            <CardDescription>
              Division-wide pipeline performance across all stages
            </CardDescription>
          </div>
          <Button 
            variant="outline" 
            size="sm" 
            onClick={() => navigate('/pipeline')}
            className="gap-2"
          >
            <Eye className="h-4 w-4" />
            View Full Pipeline
          </Button>
        </div>
      </CardHeader>
      
      <CardContent>
        {loading ? (
          <div className="text-center py-8 text-muted-foreground">
            Loading pipeline data...
          </div>
        ) : (
          <>
            {/* Total Pipeline Value */}
            <div className="mb-6 p-4 bg-primary/5 rounded-lg border border-primary/10">
              <div className="text-center">
                <p className="text-sm text-muted-foreground">Total Pipeline Value</p>
                <p className="text-3xl font-bold text-primary">{formatCurrency(totalValue)}</p>
              </div>
            </div>

        {/* Horizontal Pipeline Flow */}
        <div className="space-y-4">
          <div className="flex items-center justify-between text-sm text-muted-foreground">
            <span>Pipeline Flow</span>
            <span>Deal Count • Value</span>
          </div>
          
          <div className="flex flex-wrap gap-2">
            {pipelineData.map((stage, index) => (
              <div key={stage.name} className="flex items-center gap-2">
                <div className="flex-1 min-w-[140px]">
                  <div className="p-3 bg-card border rounded-lg hover:shadow-sm transition-shadow">
                    <div className="flex items-center justify-between mb-2">
                      <h4 className="font-medium text-sm">{stage.name}</h4>
                      <Badge 
                        variant="secondary" 
                        className={`${stage.color} text-white text-xs`}
                      >
                        {stage.count}
                      </Badge>
                    </div>
                    <p className="text-lg font-semibold text-foreground">
                      {formatCurrency(stage.value)}
                    </p>
                    
                    {/* Conversion Rate for non-terminal stages */}
                    {!stage.is_terminal && (
                      <div className="mt-2">
                        <div className="flex justify-between text-xs text-muted-foreground mb-1">
                          <span>Conversion</span>
                          <span>{stage.percentage}%</span>
                        </div>
                        <Progress value={stage.percentage} className="h-1" />
                      </div>
                    )}
                  </div>
                </div>
                
                {/* Arrow separator */}
                {index < pipelineData.length - 1 && (
                  <ArrowRight className="h-4 w-4 text-muted-foreground flex-shrink-0" />
                )}
              </div>
            ))}
          </div>
        </div>

        {/* Quick Stats */}
        <div className="grid grid-cols-2 sm:grid-cols-5 gap-4 mt-6 pt-6 border-t">
          <div className="text-center">
            <p className="text-2xl font-bold text-green-600">
              {pipelineData.find(s => s.terminal_type === "won")?.count || 0}
            </p>
            <p className="text-xs text-muted-foreground">Deals Won</p>
          </div>
          <div className="text-center">
            <p className="text-2xl font-bold text-primary">
              {pipelineData.reduce((sum, s) => !s.is_terminal ? sum + s.count : sum, 0)}
            </p>
            <p className="text-xs text-muted-foreground">Active Deals</p>
          </div>
          <div className="text-center">
            <p className="text-2xl font-bold text-foreground">
              {Math.round(
                (pipelineData.find(s => s.terminal_type === "won")?.count || 0) /
                Math.max(pipelineData.reduce((sum, s) => sum + s.count, 0), 1) * 100
              )}%
            </p>
            <p className="text-xs text-muted-foreground">Win Rate</p>
          </div>
          <div className="text-center">
            <p className="text-2xl font-bold text-foreground">
              {formatCurrency(
                (pipelineData.find(s => s.terminal_type === "won")?.value || 0) /
                Math.max(pipelineData.find(s => s.terminal_type === "won")?.count || 1, 1)
              )}
            </p>
            <p className="text-xs text-muted-foreground">Avg Deal Size</p>
          </div>
          <div className="text-center">
            <p className="text-2xl font-bold text-amber-600">
              {needPO}
            </p>
            <p className="text-xs text-muted-foreground">Need to create PO</p>
          </div>
        </div>
          </>
        )}
      </CardContent>
    </Card>
  );
}