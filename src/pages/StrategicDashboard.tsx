import { useState, useEffect, useMemo } from "react";
import { RoleBadge } from "@/components/RoleBadge";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { TeamPipelineOverview } from "@/components/dashboard/TeamPipelineOverview";
import { TeamActivitiesSummary } from "@/components/dashboard/TeamActivitiesSummary";
import { TeamReportsPreview } from "@/components/dashboard/TeamReportsPreview";
import { TeamCalendarView } from "@/components/dashboard/TeamCalendarView";
import { TeamAnalyticsOverview } from "@/components/dashboard/TeamAnalyticsOverview";
import { ManagerArchivedTable } from "@/components/dashboard/ManagerArchivedTable";
import { CalendarDays, RefreshCw } from "lucide-react";
import { DashboardHeader } from "@/components/DashboardHeader";
import { useProfile } from "@/hooks/useProfile";
import { supabase } from "@/integrations/supabase/client";
import { toast } from "sonner";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Calendar } from "@/components/ui/calendar";
import type { DateRange } from "react-day-picker";
import { format } from "date-fns";


interface Manager {
  id: string;
  name: string;
}

function buildQuarterOptions(baseDate = new Date()) {
  const y = baseDate.getFullYear();
  const years = [y - 1, y, y + 1]; // prev, current, next

  const out: string[] = [];
  for (const year of years) {
    for (let q = 1; q <= 4; q++) out.push(`Q${q} ${year}`);
  }
  return out;
}

function getCurrentQuarter(baseDate = new Date()) {
  const m = baseDate.getMonth(); // 0-11
  return Math.floor(m / 3) + 1; // 1-4
}

function parseQuarterPeriod(period: string) {
  // "Q1 2026"
  const [qPart, yPart] = period.split(" ");
  const q = Number(qPart.replace("Q", ""));
  const year = Number(yPart);

  const startMonth = (q - 1) * 3; // 0,3,6,9
  const start = new Date(Date.UTC(year, startMonth, 1));
  const end = new Date(Date.UTC(year, startMonth + 3, 1)); // exclusive
  return { start, end };
}

function getRelativeRange(range: "week" | "month" | "quarter" | "year", baseDate = new Date()) {
  const d = new Date(baseDate);
  const year = d.getFullYear();
  const month = d.getMonth();

  // normalize to UTC dates to avoid timezone edge cases
  if (range === "week") {
    // week starting Monday (adjust if you want Sunday)
    const day = d.getDay(); // 0 Sun .. 6 Sat
    const diffToMon = (day + 6) % 7;
    const start = new Date(Date.UTC(year, month, d.getDate() - diffToMon));
    const end = new Date(Date.UTC(year, month, d.getDate() - diffToMon + 7));
    return { start, end };
  }

  if (range === "month") {
    const start = new Date(Date.UTC(year, month, 1));
    const end = new Date(Date.UTC(year, month + 1, 1));
    return { start, end };
  }

  if (range === "quarter") {
    const q = Math.floor(month / 3) + 1;
    const startMonth = (q - 1) * 3;
    const start = new Date(Date.UTC(year, startMonth, 1));
    const end = new Date(Date.UTC(year, startMonth + 3, 1));
    return { start, end };
  }

  // year
  const start = new Date(Date.UTC(year, 0, 1));
  const end = new Date(Date.UTC(year + 1, 0, 1));
  return { start, end };
}


export default function StrategicDashboard() {
  const { profile } = useProfile();
  const [selectedManager, setSelectedManager] = useState<string>("all");
  const [dateRange, setDateRange] = useState<"week" | "month" | "quarter" | "year" | null>("month");
  const [customRange, setCustomRange] = useState<{ start: Date; end: Date } | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [managers, setManagers] = useState<Manager[]>([{ id: "all", name: "All Managers" }]);
  const [loadingManagers, setLoadingManagers] = useState(true);
  const quarterOptions = useMemo(() => buildQuarterOptions(new Date()), []);
  const defaultPeriod = useMemo(() => {
    const d = new Date();
    return `Q${getCurrentQuarter(d)} ${d.getFullYear()}`;
  }, []);

  const [selectedPeriod, setSelectedPeriod] = useState<string | null>(defaultPeriod);
  const [customOpen, setCustomOpen] = useState(false);

  // draft selection inside calendar
  const [draftRange, setDraftRange] = useState<DateRange | undefined>(undefined);


  const onPeriodChange = (p: string) => {
    setSelectedPeriod(p);
    setDateRange(null);
    setCustomRange(null);
  };

  const onDateRangeChange = (r: "week" | "month" | "quarter" | "year") => {
    setDateRange(r);
    setSelectedPeriod(null);
    setCustomRange(null);
  };

  // call this when user applies a custom range
  const onCustomRangeChange = (start: Date, end: Date) => {
    setCustomRange({ start, end });
    setSelectedPeriod(null);
    setDateRange(null);
  };

  const { effectiveStartDate, effectiveEndDate, effectiveLabel } = useMemo(() => {
    if (customRange) {
      return {
        effectiveStartDate: customRange.start,
        effectiveEndDate: customRange.end,
        effectiveLabel: "Custom Range",
      };
    }
    if (selectedPeriod) {
      const { start, end } = parseQuarterPeriod(selectedPeriod);
      return { effectiveStartDate: start, effectiveEndDate: end, effectiveLabel: selectedPeriod };
    }
    if (dateRange) {
      const { start, end } = getRelativeRange(dateRange);
      return { effectiveStartDate: start, effectiveEndDate: end, effectiveLabel: `This ${dateRange}` };
    }
    // fallback
    const { start, end } = getRelativeRange("month");
    return { effectiveStartDate: start, effectiveEndDate: end, effectiveLabel: "This month" };
  }, [customRange, selectedPeriod, dateRange]);

  useEffect(() => {
    if (!customOpen) return;
    if (customRange) {
      setDraftRange({ from: customRange.start, to: customRange.end });
    }
  }, [customOpen]);


  // Fetch direct-report managers from hierarchy -> structure
  useEffect(() => {
    const fetchManagers = async () => {
      if (!profile?.user_id) return;

      try {
        setLoadingManagers(true);

        // 1) Get direct reports (user_id) where I'm the manager_id
        const { data: directReports, error: hErr } = await supabase
          .from("company_hierarchy")
          .select("user_id")
          .eq("manager_id", profile.user_id);

        if (hErr) throw hErr;

        const reportIds = (directReports ?? []).map((r) => r.user_id).filter(Boolean);

        // Always keep "All Managers"
        if (reportIds.length === 0) {
          setManagers([{ id: "all", name: "All Managers" }]);
          setSelectedManager("all");
          toast.info("No direct-report managers found under you.");
          return;
        }

        // 2) Lookup names in company_structure
        const { data: users, error: sErr } = await supabase
          .from("company_structure")
          .select("user_id, full_name, role")
          .in("user_id", reportIds)
          // optional: if you ONLY want subordinates that are managers:
          .eq("role", "manager")
          .order("full_name", { ascending: true });

        if (sErr) throw sErr;

        const managerList: Manager[] = [
          { id: "all", name: "All Managers" },
          ...(users ?? []).map((u) => ({
            id: u.user_id,
            name: u.full_name ?? "(No name)",
          })),
        ];

        setManagers(managerList);

        // If previously selected manager no longer exists, reset to all
        setSelectedManager((prev) =>
          managerList.some((m) => m.id === prev) ? prev : "all"
        );
      } catch (error) {
        console.error("Error fetching managers:", error);
        toast.error("Failed to load managers list");
        setManagers([{ id: "all", name: "All Managers" }]);
        setSelectedManager("all");
      } finally {
        setLoadingManagers(false);
      }
    };

    fetchManagers();
  }, [profile?.user_id]);


  const handleRefresh = async () => {
    setRefreshing(true);
    // Simulate refresh delay
    setTimeout(() => setRefreshing(false), 1000);
  };

  return (
    <div className="space-y-6">
      {/* Header Section */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <DashboardHeader role="head" />
        <div className="flex items-center gap-4">
          <Button 
            variant="outline" 
            size="sm" 
            onClick={handleRefresh}
            disabled={refreshing}
          >
            <RefreshCw className={`h-4 w-4 mr-2 ${refreshing ? 'animate-spin' : ''}`} />
            Refresh
          </Button>
        </div>
      </div>

      {/* Filters Section */}
      <div className="flex flex-col lg:flex-row gap-4 items-start lg:items-end">
        <div className="flex flex-col gap-2">
          <label className="text-sm font-medium text-foreground">Manager</label>
          <Select value={selectedManager} onValueChange={setSelectedManager}>
            <SelectTrigger className="w-full sm:w-[200px]">
              <SelectValue placeholder="Select manager" />
            </SelectTrigger>
            <SelectContent>
              {managers.map((manager) => (
                <SelectItem key={manager.id} value={manager.id}>
                  {manager.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>

        <div className="flex flex-col gap-2">
          <label className="text-sm font-medium text-foreground">Period</label>
          <Select
            value={selectedPeriod ?? undefined}
            onValueChange={onPeriodChange}
          >
            <SelectTrigger className="w-full sm:w-[150px]">
              <SelectValue placeholder="Select period" />
            </SelectTrigger>
            <SelectContent>
              {quarterOptions.map((p) => (
                <SelectItem key={p} value={p}>{p}</SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>

        <div className="flex flex-col gap-2">
          <label className="text-sm font-medium text-foreground">Date Range</label>
          <Select
            value={dateRange ?? undefined}
            onValueChange={(v) => onDateRangeChange(v as "week" | "month" | "quarter" | "year")}
          >
            <SelectTrigger className="w-full sm:w-[150px]">
              <SelectValue placeholder="Select range" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="week">This Week</SelectItem>
              <SelectItem value="month">This Month</SelectItem>
              <SelectItem value="quarter">This Quarter</SelectItem>
              <SelectItem value="year">This Year</SelectItem>
            </SelectContent>
          </Select>
        </div>

        <div className="flex gap-2">
          <Popover open={customOpen} onOpenChange={setCustomOpen}>
            <PopoverTrigger asChild>
              <Button variant="outline" size="sm" className="gap-2">
                <CalendarDays className="h-4 w-4" />
                {customRange
                  ? `${format(customRange.start, "MMM d, yyyy")} - ${format(customRange.end, "MMM d, yyyy")}`
                  : "Custom Range"}
              </Button>
            </PopoverTrigger>

            <PopoverContent className="w-auto p-3" align="end">
              <div className="space-y-3">
                <Calendar
                  mode="range"
                  selected={draftRange}
                  onSelect={setDraftRange}
                  numberOfMonths={2}
                  initialFocus
                />

                <div className="flex justify-end gap-2">
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => {
                      setDraftRange(undefined);
                      setCustomRange(null); // optional: clears custom
                      setCustomOpen(false);
                    }}
                  >
                    Clear
                  </Button>

                  <Button
                    size="sm"
                    disabled={!draftRange?.from || !draftRange?.to}
                    onClick={() => {
                      if (!draftRange?.from || !draftRange?.to) return;

                      // IMPORTANT: ensure start <= end (calendar usually ensures this)
                      onCustomRangeChange(draftRange.from, draftRange.to);

                      setCustomOpen(false);
                    }}
                  >
                    Apply
                  </Button>
                </div>
              </div>
            </PopoverContent>
          </Popover>
        </div>
      </div>

      {/* Manager Archived Section */}
      <ManagerArchivedTable
        period={selectedPeriod ?? undefined}
        startDate={effectiveStartDate}
        endDate={effectiveEndDate}
        managerId={selectedManager} // "all" or uuid
      />



      {/* Main Dashboard Grid */}
      <div className="grid grid-cols-1 xl:grid-cols-3 gap-6">
        {/* Left Column - Primary Content */}
        <div className="xl:col-span-2 space-y-6">
          <TeamPipelineOverview
            selectedManager={selectedManager} // "all" or uuid (user_id)
            startDate={effectiveStartDate}
            endDate={effectiveEndDate}
          />
          <TeamActivitiesSummary
            selectedRep={selectedManager} // "all" or manager uuid
            startDate={effectiveStartDate}
            endDate={effectiveEndDate}
          />
          <TeamAnalyticsOverview
            selectedRep={selectedManager}
            startDate={effectiveStartDate}
            endDate={effectiveEndDate}
          />
        </div>

        {/* Right Column - Secondary Content */}
        <div className="space-y-6">
          {/* {"Teram Report will be remove until future implementation by Jourast L"}
          <TeamReportsPreview selectedRep={selectedManager} dateRange={dateRange} /> */}
          <TeamCalendarView
            selectedRep={selectedManager}     // "all" or manager uuid
            startDate={effectiveStartDate}
            endDate={effectiveEndDate}
          />
        </div>
      </div>
    </div>
  );
}