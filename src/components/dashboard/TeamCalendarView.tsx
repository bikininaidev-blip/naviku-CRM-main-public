import { useState, useEffect } from "react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Calendar as CalendarIcon, Clock, MapPin, Users, ChevronLeft, ChevronRight } from "lucide-react";
import { useNavigate } from "react-router-dom";
import { supabase } from "@/integrations/supabase/client";
import { useProfile } from "@/hooks/useProfile";
import {
  addDays,
  addMonths,
  addWeeks,
  endOfMonth,
  endOfWeek,
  format,
  isSameDay,
  isSameMonth,
  isToday,
  startOfMonth,
  startOfWeek,
  subMonths,
  subWeeks,
} from "date-fns";


interface DivisionCalendarViewProps {
  selectedRep: string; // "all" or manager uuid
  startDate: Date;
  endDate: Date;
}


interface CalendarEvent {
  id: string;
  title: string;
  type: "meeting" | "call" | "demo" | "training";
  startTime: Date;
  endTime: Date;
  location?: string;
  attendees: {
    name: string;
    avatar?: string;
    initials: string;
    isExternal?: boolean;
  }[];
  customerName?: string;
  priority: "high" | "medium" | "low";
}

export function TeamCalendarView({ selectedRep, startDate, endDate }: DivisionCalendarViewProps) {
  const navigate = useNavigate();
  const { profile } = useProfile();

  const [events, setEvents] = useState<CalendarEvent[]>([]);
  const [viewMode, setViewMode] = useState<"week" | "month">("week");
  const [cursorDate, setCursorDate] = useState(new Date());

  useEffect(() => {
    const run = async () => {
      if (!profile?.user_id) {
        setEvents([]);
        return;
      }

      // Root manager:
      // - "all" means start from current user
      // - otherwise start from the selected manager
      const rootManagerId = selectedRep === "all" ? profile.user_id : selectedRep;

      // 1) Load hierarchy edges, then collect ALL descendants (including root)
      const { data: hierarchyRows, error: hErr } = await supabase
        .from("company_hierarchy")
        .select("user_id, manager_id");

      if (hErr) {
        console.error("Failed to load hierarchy:", hErr);
        setEvents([]);
        return;
      }

      const visibleUserIds = collectDescendants(
        rootManagerId,
        (hierarchyRows ?? []) as { user_id: string; manager_id: string | null }[]
      );

      if (visibleUserIds.length === 0) {
        setEvents([]);
        return;
      }

      // 2) Query activities using your rule:
      // - must have due_at OR scheduled_at
      // - if both exist, prioritize scheduled_at for date filtering
      //
      // PostgREST makes this easiest as 2 queries:
      // A) scheduled_at in range (scheduled_at not null)
      // B) scheduled_at is null AND due_at in range
      const startIso = startDate.toISOString();
      const endIso = endDate.toISOString();

      const qScheduled = supabase
        .from("sales_activities")
        .select("id, activity_type, subject, status, scheduled_at, due_at, created_by, customer_id")
        .in("created_by", visibleUserIds)
        .not("scheduled_at", "is", null)
        .gte("scheduled_at", startIso)
        .lt("scheduled_at", endIso);

      const qDueOnly = supabase
        .from("sales_activities")
        .select("id, activity_type, subject, status, scheduled_at, due_at, created_by, customer_id")
        .in("created_by", visibleUserIds)
        .is("scheduled_at", null)
        .not("due_at", "is", null)
        .gte("due_at", startIso)
        .lt("due_at", endIso);

      const [{ data: a1, error: e1 }, { data: a2, error: e2 }] = await Promise.all([
        qScheduled,
        qDueOnly,
      ]);

      if (e1 || e2) {
        console.error("Failed to load activities:", e1 ?? e2);
        setEvents([]);
        return;
      }

      const merged = [...(a1 ?? []), ...(a2 ?? [])];

      // 3) Load rep names (company_structure) for attendee display
      const repIds = Array.from(new Set(merged.map((r) => r.created_by).filter(Boolean))) as string[];
      const { data: reps, error: rErr } = repIds.length
        ? await supabase
            .from("company_structure")
            .select("user_id, full_name")
            .in("user_id", repIds)
        : { data: [], error: null };

      if (rErr) console.warn("Failed loading rep names:", rErr);

      const repNameById = new Map<string, string>();
      for (const r of reps ?? []) {
        repNameById.set(r.user_id, r.full_name ?? "(No name)");
      }

      // 4) Map to CalendarEvent
      const mapped: CalendarEvent[] = merged
        .map((row) => {
          const start = (row.scheduled_at ?? row.due_at) ? new Date(row.scheduled_at ?? row.due_at) : null;
          if (!start) return null;

          // simple default endTime (30 mins) if you don't store duration
          const end = new Date(start.getTime() + 30 * 60 * 1000);

          const repName = row.created_by ? repNameById.get(row.created_by) ?? "(No name)" : "(No name)";
          const initials = repName
            .split(" ")
            .filter(Boolean)
            .slice(0, 2)
            .map((s) => s[0]?.toUpperCase())
            .join("") || "??";

          return {
            id: row.id,
            title: row.subject ?? row.activity_type ?? "Activity",
            type: normalizeType(row.activity_type),
            startTime: start,
            endTime: end,
            location: undefined,
            customerName: undefined, // you can enrich later by joining organizations if needed
            attendees: [
              {
                name: repName,
                initials,
              },
            ],
            priority: "medium",
          } satisfies CalendarEvent;
        })
        .filter(Boolean) as CalendarEvent[];

      // Sort by start time
      mapped.sort((a, b) => a.startTime.getTime() - b.startTime.getTime());

      setEvents(mapped);
    };

    run();
  }, [profile?.user_id, selectedRep, startDate, endDate]);

  const goPrev = () => {
    setCursorDate((d) => (viewMode === "week" ? subWeeks(d, 1) : subMonths(d, 1)));
  };

  const goNext = () => {
    setCursorDate((d) => (viewMode === "week" ? addWeeks(d, 1) : addMonths(d, 1)));
  };

  const weekStart = startOfWeek(cursorDate, { weekStartsOn: 1 });
  const weekDays = Array.from({ length: 7 }, (_, i) => addDays(weekStart, i));

  const monthStart = startOfMonth(cursorDate);
  const monthGridStart = startOfWeek(monthStart, { weekStartsOn: 1 });
  const monthGridEnd = endOfWeek(endOfMonth(cursorDate), { weekStartsOn: 1 });

  const monthDays: Date[] = [];
  for (let d = monthGridStart; d <= monthGridEnd; d = addDays(d, 1)) {
    monthDays.push(d);
  }

  const eventsForDay = (day: Date) =>
    events.filter((e) => isSameDay(e.startTime, day));


  function collectDescendants(
    rootId: string,
    edges: { user_id: string; manager_id: string | null }[]
  ) {
    const byManager = new Map<string, string[]>();

    for (const row of edges) {
      if (!row.manager_id) continue;
      const arr = byManager.get(row.manager_id) ?? [];
      arr.push(row.user_id);
      byManager.set(row.manager_id, arr);
    }

    const out = new Set<string>();
    const stack: string[] = [rootId];

    while (stack.length) {
      const cur = stack.pop()!;
      if (out.has(cur)) continue;
      out.add(cur);

      const kids = byManager.get(cur) ?? [];
      for (const k of kids) stack.push(k);
    }

    return Array.from(out);
  }

  function normalizeType(activityType?: string | null): "meeting" | "call" | "demo" | "training" {
    const t = (activityType ?? "").toLowerCase();
    if (t.includes("call")) return "call";
    if (t.includes("demo")) return "demo";
    if (t.includes("train")) return "training";
    return "meeting";
  }


  const getEventTypeColor = (type: string) => {
    switch (type) {
      case "demo": return "bg-purple-100 text-purple-800 border-purple-200";
      case "meeting": return "bg-blue-100 text-blue-800 border-blue-200";
      case "call": return "bg-green-100 text-green-800 border-green-200";
      case "training": return "bg-orange-100 text-orange-800 border-orange-200";
      default: return "bg-gray-100 text-gray-800 border-gray-200";
    }
  };

  const getPriorityColor = (priority: string) => {
    switch (priority) {
      case "high": return "border-l-red-500";
      case "medium": return "border-l-yellow-500";
      case "low": return "border-l-green-500";
      default: return "border-l-gray-500";
    }
  };

  const formatEventTime = (startTime: Date, endTime: Date) => {
    const start = startTime.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    const end = endTime.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    return `${start} - ${end}`;
  };

  const formatEventDate = (date: Date) => {
    const today = new Date();
    const tomorrow = new Date(today);
    tomorrow.setDate(tomorrow.getDate() + 1);
    
    if (date.toDateString() === today.toDateString()) {
      return "Today";
    } else if (date.toDateString() === tomorrow.toDateString()) {
      return "Tomorrow";
    } else {
      return date.toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric' });
    }
  };

  // Group events by date
  const groupedEvents = events.reduce((groups, event) => {
    const date = event.startTime.toDateString();
    if (!groups[date]) {
      groups[date] = [];
    }
    groups[date].push(event);
    return groups;
  }, {} as Record<string, CalendarEvent[]>);

  const sortedDates = Object.keys(groupedEvents).sort((a, b) => 
    new Date(a).getTime() - new Date(b).getTime()
  );

  return (
    <Card>
      <CardHeader>
        <div className="flex items-center justify-between">
          <div>
            <CardTitle className="flex items-center gap-2">
              <CalendarIcon className="h-5 w-5 text-primary" />
              Team Calendar
            </CardTitle>
            <CardDescription>
              Upcoming events and meetings across your division
            </CardDescription>
          </div>
          <div className="flex items-center gap-2">
            <div className="flex items-center border rounded-md">
              <Button 
                variant={viewMode === "week" ? "default" : "ghost"} 
                size="sm"
                onClick={() => setViewMode("week")}
                className="rounded-r-none border-r"
              >
                Week
              </Button>
              <Button 
                variant={viewMode === "month" ? "default" : "ghost"} 
                size="sm"
                onClick={() => setViewMode("month")}
                className="rounded-l-none"
              >
                Month
              </Button>
            </div>
            <Button 
              variant="outline" 
              size="sm" 
              onClick={() => navigate('/calendar')}
            >
              View Full Calendar
            </Button>
          </div>
        </div>
      </CardHeader>
      
      <CardContent>
        {/* Navigation */}
        <div className="flex items-center justify-between mb-4">
          <h4 className="font-medium text-foreground">
            {viewMode === "week"
              ? `Week of ${format(weekStart, "MMM d, yyyy")}`
              : format(cursorDate, "MMMM yyyy")}
          </h4>

          <div className="flex items-center gap-2">
            <Button variant="ghost" size="sm" onClick={goPrev}>
              <ChevronLeft className="h-4 w-4" />
            </Button>

            <span className="text-sm text-muted-foreground">
              {viewMode === "week" ? "Week" : "Month"}
            </span>

            <Button variant="ghost" size="sm" onClick={goNext}>
              <ChevronRight className="h-4 w-4" />
            </Button>
          </div>
        </div>

        {/* Calendar Grid */}
        <div className="border rounded-lg overflow-hidden">
          {/* Weekday Header */}
          <div className="grid grid-cols-7 bg-muted/40">
            {["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].map((d) => (
              <div key={d} className="px-2 py-2 text-xs font-medium text-muted-foreground">
                {d}
              </div>
            ))}
          </div>

          {/* Days */}
          <div className="grid grid-cols-7">
            {(viewMode === "week" ? weekDays : monthDays).map((day) => {
              const dayEvents = eventsForDay(day);

              const mutedOutsideMonth = viewMode === "month" && !isSameMonth(day, cursorDate);
              const isSelectedWeekDay = viewMode === "week";

              return (
                <div
                  key={day.toISOString()}
                  className={[
                    "min-h-[110px] border-t border-l p-2 align-top",
                    mutedOutsideMonth ? "bg-muted/20 text-muted-foreground" : "bg-background",
                    isToday(day) ? "ring-1 ring-primary/40" : "",
                  ].join(" ")}
                >
                  {/* Day number */}
                  <div className="flex items-center justify-between mb-2">
                    <div className="text-sm font-medium">
                      {format(day, "d")}
                    </div>
                    {dayEvents.length > 0 && (
                      <div className="text-[10px] px-2 py-0.5 rounded-full bg-primary/10 text-primary">
                        {dayEvents.length}
                      </div>
                    )}
                  </div>

                  {/* Event pills */}
                  <div className="space-y-1">
                    {dayEvents.slice(0, 3).map((event) => (
                      <button
                        key={event.id}
                        className="w-full text-left text-xs px-2 py-1 rounded-md bg-muted hover:bg-muted/80 transition"
                        onClick={() => navigate("/calendar")}
                        title={`${event.title} (${format(event.startTime, "HH:mm")})`}
                      >
                        <div className="truncate font-medium">{event.title}</div>
                        <div className="truncate text-[10px] text-muted-foreground">
                          {format(event.startTime, "HH:mm")}
                        </div>
                      </button>
                    ))}

                    {dayEvents.length > 3 && (
                      <div className="text-[10px] text-muted-foreground px-1">
                        +{dayEvents.length - 3} more
                      </div>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        {events.length === 0 && (
          <div className="text-center py-8 text-muted-foreground">
            <CalendarIcon className="h-5 w-5 text-primary" />
            <p>No events in this range.</p>
          </div>
        )}
      </CardContent>

    </Card>
  );
}