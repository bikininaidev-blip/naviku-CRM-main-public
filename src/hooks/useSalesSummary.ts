import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "./useAuth";
import { useProfile, getVisibleUserIds } from '@/hooks/useProfile';

export type TargetStatus = "exceeded" | "below" | "not_set";

export interface SalesSummaryMetrics {
  totalRevenue: number;
  totalMargin: number;
  marginPercentage: number;
  dealsClosed: number;
  targetAchievement: number | null; // null = target not set
  targetStatus: TargetStatus;
  averageDealSize: number;
  conversionRate: number;
  topPerformers: Array<{
    id: string;
    name: string;
    revenue: number;
    margin: number;
    deals: number;
  }>;
  revenueByMonth: Array<{
    month: string;
    revenue: number;
    margin: number;
    deals: number;
  }>;
  pipelineByStage: Array<{
    stage: string;
    count: number;
    value: number;
  }>;
}

export const useSalesSummary = (startDate?: Date, endDate?: Date) => {
  const { user } = useAuth();
  const { profile } = useProfile();

  return useQuery({
    queryKey: ['sales-summary', user?.id, profile?.role, startDate, endDate],
    queryFn: async () => {
      if (!user || !profile) throw new Error('Not authenticated');

      // Build date filter
      let dateFilter = '';
      if (startDate && endDate) {
        dateFilter = `and created_at >= '${startDate.toISOString()}' and created_at <= '${endDate.toISOString()}'`;
      }
      // ✔ Get visible IDs
      const ids = await getVisibleUserIds(profile);
      
      // Get won opportunities based on role
      let query = supabase
        .from('opportunities')
        .select(`
          id,
          amount,
          currency,
          created_at,
          owner_id,
          user_profiles: company_structure(full_name),
          pipeline_items(cost_of_goods, service_costs, other_expenses)
        `)
        .eq('is_won', true)
        .in('owner_id', ids)

      const { data: wonOpps, error } = await query;
      //c.log('Visible IDs for sales summary:', ids);
      if (error) throw error;

      // Revenue dan Margin HANYA dari projects yang sudah dibuat (setelah form add project di-submit)
      // Revenue tidak dihitung dari opportunities yang won, hanya menunggu project dibuat
      const wonOppIds = (wonOpps || []).map((o: any) => o.id);
      let totalRevenue = 0;
      let totalMargin = 0;
      let projectsMap = new Map<string, any>(); // opportunity_id -> project
      try {
        const { data: projects, error: projErr } = await supabase
          .from('projects')
          .select('opportunity_id, po_amount, created_at')
          .in('opportunity_id', wonOppIds);
        if (projErr) throw projErr;
        const projList = projects || [];
        if (projList.length > 0) {
          // Build map for easy lookup
          projList.forEach((p: any) => {
            projectsMap.set(p.opportunity_id, p);
          });
          
          totalRevenue = projList.reduce((sum: number, p: any) => sum + (Number(p.po_amount) || 0), 0);
          const projectOppIds = projList.map((p: any) => p.opportunity_id).filter(Boolean);
          const { data: pipeItems, error: pipeErr } = await supabase
            .from('pipeline_items')
            .select('opportunity_id, cost_of_goods, service_costs, other_expenses, status')
            .in('opportunity_id', projectOppIds)
            .eq('status', 'won');
          if (pipeErr) throw pipeErr;
          const totalCosts = (pipeItems || []).reduce((sum: number, item: any) => {
            const cogs = Number(item.cost_of_goods) || 0;
            const svc = Number(item.service_costs) || 0;
            const other = Number(item.other_expenses) || 0;
            return sum + cogs + svc + other;
          }, 0);
          totalMargin = totalRevenue - totalCosts;
        } else {
          // Tidak ada projects -> revenue dan margin = 0 (tidak fallback ke opportunities)
          totalRevenue = 0;
          totalMargin = 0;
        }
      } catch (e) {
        // Jika projects atau pipeline query gagal, revenue dan margin = 0
        totalRevenue = 0;
        totalMargin = 0;
      }

      const marginPercentage = totalRevenue > 0 && totalMargin > 0 ? (totalMargin / totalRevenue) * 100 : 0;
      
      const dealsClosed = wonOpps?.length || 0;

      // Get targets for achievement calculation
      const { data: targets } = await supabase
        .from('sales_targets')
        .select('amount')
        .eq('assigned_to', profile.user_id)
        .gte('period_end', new Date().toISOString().split('T')[0])
        .lte('period_start', new Date().toISOString().split('T')[0])
        .maybeSingle();

      //c.log('Manager revenue fetched:', totalRevenue);
      //c.log('Manager targets fetched:', targets);
      const targetAchievement = targets?.amount && targets.amount > 0? (totalRevenue / targets.amount) * 100: null;
      const targetStatus: TargetStatus = targetAchievement == null? "not_set": targetAchievement >= 100? "exceeded": "below";
      const averageDealSize = dealsClosed > 0 ? totalRevenue / dealsClosed : 0;

      // Calculate top performers - HANYA dari projects yang sudah dibuat
      const performerMap = new Map<string, { name: string; revenue: number; margin: number; deals: number }>();
      wonOpps?.forEach(opp => {
        const project = projectsMap.get(opp.id);
        if (!project) return; // Skip jika belum ada project
        
        const ownerId = opp.owner_id;
        const ownerName = (opp.user_profiles as any)?.full_name || 'Unknown';
        const existing = performerMap.get(ownerId) || { name: ownerName, revenue: 0, margin: 0, deals: 0 };
        
        const pipelineItems = (opp.pipeline_items as any[]) || [];
        const oppTotalCosts = pipelineItems.reduce((sum: number, item: any) => {
          const cogs = Number(item.cost_of_goods) || 0;
          const svc = Number(item.service_costs) || 0;
          const other = Number(item.other_expenses) || 0;
          return sum + cogs + svc + other;
        }, 0);
        const projectRevenue = Number(project.po_amount) || 0;
        const oppMargin = projectRevenue - oppTotalCosts;
        
        existing.revenue += projectRevenue; // Revenue dari project, bukan opportunity
        existing.margin += oppMargin;
        existing.deals += 1;
        performerMap.set(ownerId, existing);
      });

      const topPerformers = Array.from(performerMap.entries())
        .map(([id, data]) => ({ id, ...data }))
        .sort((a, b) => b.revenue - a.revenue)
        .slice(0, 5);

      // Revenue by month - HANYA dari projects yang sudah dibuat
      const monthMap = new Map<string, { revenue: number; margin: number; deals: number }>();
      wonOpps?.forEach(opp => {
        const project = projectsMap.get(opp.id);
        if (!project) return; // Skip jika belum ada project
        
        // Use project created_at untuk grouping by month
        const month = new Date(project.created_at || opp.created_at).toLocaleDateString('en-US', { month: 'short', year: 'numeric' });
        const existing = monthMap.get(month) || { revenue: 0, margin: 0, deals: 0 };
        
        const pipelineItems = (opp.pipeline_items as any[]) || [];
        const oppTotalCosts = pipelineItems.reduce((sum: number, item: any) => {
          const cogs = Number(item.cost_of_goods) || 0;
          const svc = Number(item.service_costs) || 0;
          const other = Number(item.other_expenses) || 0;
          return sum + cogs + svc + other;
        }, 0);
        const projectRevenue = Number(project.po_amount) || 0;
        const oppMargin = projectRevenue - oppTotalCosts;
        
        existing.revenue += projectRevenue; // Revenue dari project, bukan opportunity
        existing.margin += oppMargin;
        existing.deals += 1;
        monthMap.set(month, existing);
      });

      const revenueByMonth = Array.from(monthMap.entries())
        .map(([month, data]) => ({ month, ...data }))
        .sort((a, b) => new Date(a.month).getTime() - new Date(b.month).getTime());

      // Get pipeline by stage
      const { data: pipelineData } = await supabase
        .from('opportunities')
        .select('stage, amount')
        .eq('status', 'open');

      const stageMap = new Map<string, { count: number; value: number }>();
      pipelineData?.forEach(opp => {
        const existing = stageMap.get(opp.stage) || { count: 0, value: 0 };
        existing.count += 1;
        existing.value += opp.amount || 0;
        stageMap.set(opp.stage, existing);
      });

      const pipelineByStage = Array.from(stageMap.entries())
        .map(([stage, data]) => ({ stage, ...data }));

      // Get total opportunities for conversion rate
      const { count: totalOpps } = await supabase
        .from('opportunities')
        .select('*', { count: 'exact', head: true })
        .eq('status', 'open');

      const conversionRate = totalOpps ? (dealsClosed / totalOpps) * 100 : 0;

      return {
        totalRevenue,
        totalMargin,
        marginPercentage,
        dealsClosed,
        targetAchievement,
        targetStatus,
        averageDealSize,
        conversionRate,
        topPerformers,
        revenueByMonth,
        pipelineByStage,
      } as SalesSummaryMetrics;
    },
    enabled: !!user && !!profile && ['manager', 'head', 'admin'].includes(profile.role),
  });
};
