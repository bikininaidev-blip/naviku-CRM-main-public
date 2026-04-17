import React, { useState, useEffect } from 'react';
import { ChevronLeft, ChevronRight, Plus, MoreHorizontal, Edit, Trash2, MapPin, Clock, FileText } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { AddEventModal } from '@/components/modals/AddEventModal';
import { EventDetailModal } from '@/components/modals/EventDetailModal';
import { useAuth } from '@/hooks/useAuth';
import { useProfile, getVisibleUserIds } from '@/hooks/useProfile';
import { supabase } from '@/integrations/supabase/client';
import { useToast } from '@/hooks/use-toast';
import { format, startOfMonth, endOfMonth, eachDayOfInterval, isSameMonth, isSameDay, isToday, addMonths, subMonths, parseISO, set } from 'date-fns';

interface CalendarEvent {
  id: string;
  subject: string;
  starts_at: string;
  ends_at?: string | null;
  location?: string | null;
  description?: string | null;
  type?: string | null;
  status?: string;
  created_at: string;
  opportunity_name?: string | null;
  activity_type: "call" | "meeting_online" | "visit" | "go_show";
  customer_id: string;
  customer_name?: string;
  opportunity_id?: string;
  scheduled_at: string;
  notes?: string;
  created_by: string;
  due_at: string | null;
  owner_name?: string | null;
}

interface Organization {
  id: string;
  name: string;
}
interface Contact {
  id: string; // formatted as "org:{uuid}" or "ctc:{uuid}"
  full_name: string;
  source: "org" | "ctc";
  raw_id: string; // the underlying UUID without prefix, useful for DB writes
  email?: string | null;
  phone?: string | null;
}
interface Opportunity {
  id: string;
  name: string;
}


// let visibleUserIds = [];

export const CalendarView: React.FC = () => {
  const { user } = useAuth();
  const { profile } = useProfile();
  const { toast } = useToast();
  const [currentDate, setCurrentDate] = useState(new Date());
  const [events, setEvents] = useState<CalendarEvent[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [isAddModalOpen, setIsAddModalOpen] = useState(false);
  const [selectedDate, setSelectedDate] = useState<Date | undefined>();
  const [selectedEvent, setSelectedEvent] = useState<CalendarEvent | null>(null);
  const [newSelectedEvent, setNewSelectedEvent] = useState<CalendarEvent | null>(null);
  const [isDetailModalOpen, setIsDetailModalOpen] = useState(false);
  const [isAddActivityOpen, setIsAddActivityOpen] = useState(false);
  const [organizations, setOrganizations] = useState<Organization[]>([]);
  const [contacts, setContacts] = useState<Contact[]>([]);
  const [opportunities, setOpportunities] = useState<Opportunity[]>([]);
  const [newActivity, setNewActivity] = useState<Partial<CalendarEvent>>({
    activity_type: "call",
    customer_id: "",
    scheduled_at: format(new Date(), "yyyy-MM-dd'T'HH:mm"),
    status: "scheduled",
    notes: ""
  });
  const [selectedContactRef, setSelectedContactRef] = useState<string>("none")
  const [editingActivity, setEditingActivity] = useState<CalendarEvent | null>(null);
  const [visibleUserIds, setVisibleUserIds] = useState<string[]>([]);
  type ManagerFilterValue = "all" | "me" | string;
  const [selectedManager, setSelectedManager] = useState<ManagerFilterValue>("me");
  const [managerOptions, setManagerOptions] = useState<
    { value: string; label: string; role?: string }[]
  >([]);
  const [userNameMap, setUserNameMap] = useState<Record<string, string>>({});
  const canEditEvent = (e: CalendarEvent) => e.created_by === user?.id;
  const [isEditEventOpen, setIsEditEventOpen] = useState(false);


  const loadUserNames = async (userIds: string[]) => {
    const map: Record<string, string> = {};

    if (!profile || userIds.length === 0) {
      // still include current user if possible
      if (user?.id) map[user.id] = profile?.full_name || "Me";
      setUserNameMap(map);
      return map;
    }

    const { data, error } = await supabase
      .from("company_structure")
      .select("user_id, full_name")
      .in("user_id", userIds)
      .eq("client_id", profile.client_id);

    if (error) throw error;

    (data || []).forEach((p: any) => {
      map[p.user_id] = p.full_name || "Unknown";
    });

    // Always set my own name as fallback
    if (user?.id && !map[user.id]) {
      map[user.id] = profile?.full_name || "Me";
    }

    setUserNameMap(map);
    return map;
  };

  const isMyEvent = (e: CalendarEvent) => e.created_by === user?.id;

  const eventClassName = (e: CalendarEvent) =>
    isMyEvent(e)
      ? "bg-blue-500/15 text-blue-700 hover:bg-blue-500/25"
      : "bg-red-500/10 text-red-700 hover:bg-red-500/20";


  useEffect(() => {
    if (selectedEvent) {
      setNewActivity({
        activity_type: selectedEvent.activity_type || "call",
        customer_id: selectedEvent.customer_id || "",
        opportunity_id: selectedEvent.opportunity_id || "",
        scheduled_at: selectedEvent.scheduled_at? 
          format(new Date(selectedEvent.scheduled_at), "yyyy-MM-dd'T'HH:mm")
        : format(new Date(), "yyyy-MM-dd'T'HH:mm"),
        status: selectedEvent.status || "scheduled",
        notes: selectedEvent.notes || "",
      });

      loadContacts();
      //c.log("Print out new activity",newActivity)
      setEditingActivity(selectedEvent);
    }
  }, [selectedEvent]);

  const loadManagerFilterOptions = async () => {
    if (!profile || !user) return;

    // Only head/manager should get dropdown
    if (profile.role !== "head" && profile.role !== "manager") {
      setManagerOptions([]);
      return;
    }

    // Direct reports = rows where manager_id = current user
    const { data: directEdges, error: edgeErr } = await supabase
      .from("company_hierarchy")
      .select("user_id")
      .eq("manager_id", user.id)
      .eq("client_id", profile.client_id);

    if (edgeErr) throw edgeErr;

    const directUserIds = (directEdges || []).map((r) => r.user_id);
    if (directUserIds.length === 0) {
      setManagerOptions([]);
      return;
    }

    const { data: directProfiles, error: profErr } = await supabase
      .from("user_profiles")
      .select("user_id, full_name, role")
      .in("user_id", directUserIds)
      .eq("client_id", profile.client_id)
      .eq("is_active", true);

    if (profErr) throw profErr;

    // head can filter direct managers + direct AM
    // manager can filter direct AM only
    const allowed = (directProfiles || []).filter((p) => {
      if (profile.role === "head") return p.role === "manager" || p.role === "account_manager";
      if (profile.role === "manager") return p.role === "account_manager";
      return false;
    });

    setManagerOptions(
      allowed
        .sort((a, b) => (a.full_name || "").localeCompare(b.full_name || ""))
        .map((p) => ({
          value: p.user_id,
          label: p.full_name,
          role: p.role,
        }))
    );
  };

  const getSubtreeUserIds = async (rootUserId: string) => {
    if (!profile) return [rootUserId];

    const visited = new Set<string>();
    const queue: string[] = [rootUserId];
    visited.add(rootUserId);

    while (queue.length) {
      // batch to reduce query size
      const batch = queue.splice(0, 50);

      const { data, error } = await supabase
        .from("company_hierarchy")
        .select("user_id, manager_id")
        .in("manager_id", batch)
        .eq("client_id", profile.client_id);

      if (error) throw error;

      for (const row of data || []) {
        const childId = row.user_id;
        if (!visited.has(childId)) {
          visited.add(childId);
          queue.push(childId);
        }
      }
    }

    return Array.from(visited);
  };

  const fetchEvents = async (
    userIdsParam?: string[],
    nameMapParam?: Record<string, string>
  ) => {
    if (!user || !profile) return;

    const userIds = userIdsParam ?? visibleUserIds;     // ✅ fallback
    const nm = nameMapParam ?? userNameMap;

    if (!userIds || userIds.length === 0) {
      // don't wipe the calendar if filter not ready yet
      return;
    }

    try {
      setIsLoading(true);

      const startDate = startOfMonth(currentDate);
      const endDate = endOfMonth(currentDate);

      const { data: organizationData, error: organizationError } = await supabase
        .from("organizations")
        .select("id, name")
        .eq("is_active", true)
        .in("created_by", userIds)
        .eq("client_id", profile.client_id)
        .order("name");

      if (organizationError) throw organizationError;
      setOrganizations(organizationData || []);

      const { data: scheduledData, error: scheduledError } = await supabase
        .from("sales_activities")
        .select("*, opportunity:opportunities!sales_activities_opportunity_id_fkey(name)")
        .in("created_by", userIds)
        .not("scheduled_at", "is", null)
        .gte("scheduled_at", startDate.toISOString())
        .lte("scheduled_at", endDate.toISOString());

      const { data: dueDataRaw, error: dueError } = await supabase
        .from("sales_activities")
        .select("*, opportunity:opportunities!sales_activities_opportunity_id_fkey(name)")
        .in("created_by", userIds)
        .not("due_at", "is", null)
        .gte("due_at", startDate.toISOString())
        .lte("due_at", endDate.toISOString());

      if (scheduledError || dueError) throw { scheduledError, dueError };

      const dueData = (dueDataRaw || []).map((item: any) => ({
        ...item,
        scheduled_at: item.scheduled_at ?? item.due_at,
      }));

      const combined = [...(scheduledData || []), ...(dueData || [])];
      const deduped = Array.from(new Map(combined.map((i) => [i.id, i])).values());

      const mappedEvents: CalendarEvent[] = deduped.map((a: any) => ({
        id: a.id,
        subject: a.subject || (a.activity_type ? String(a.activity_type).replace("_", " ") : "Activity"),
        starts_at: a.scheduled_at,
        ends_at: null,
        location: null,
        description: a.description || a.notes || null,
        type: a.activity_type || null,
        status: a.status || undefined,
        opportunity_name: a.opportunity?.name || null,
        created_at: a.created_at || new Date().toISOString(),
        activity_type: a.activity_type,
        customer_id: a.customer_id,
        customer_name: a.customer_name || null,
        opportunity_id: a.opportunity_id || null,
        scheduled_at: a.scheduled_at,
        notes: a.notes || null,
        created_by: a.created_by,
        due_at: a.due_at || null,
        owner_name: nm[a.created_by] || null,
      }));

      setEvents(mappedEvents);
    } catch (error) {
      console.error("Error fetching events:", error);
      toast({ title: "Error", description: "Failed to load events.", variant: "destructive" });
    } finally {
      setIsLoading(false);
    }
  };


  const loadContacts = async (organizationId?: string) => {
    try {
      // Load organization contacts
      let orgQuery = supabase.from('organization_contacts').select('id, full_name').eq('is_active', true);
      if (organizationId) {
        orgQuery = orgQuery.eq('organization_id', organizationId);
      }
      const {
        data: orgData,
        error: orgError
      } = await orgQuery.order('full_name');
      if (orgError) throw orgError;
      let merged: Contact[] = (orgData || []).map((c: any) => ({
        id: `org:${c.id}`,
        raw_id: c.id,
        full_name: c.full_name,
        source: 'org'
      }));

      //c.log('Loaded organization contacts:', merged);

      // Load personal contacts for this organization by matching company name
      if (organizationId && user) {
        const orgName = organizations.find(o => o.id === organizationId)?.name;
        //c.log('Organization name for personal contacts:', orgName);
        if (orgName) {
          const {
            data: personalData,
            error: personalError
          } = await supabase.from('contacts').select('id, name, email, phone').eq('company', orgName).in('user_id', visibleUserIds).order('name');
          if (personalError) throw personalError;
          const personalMapped: Contact[] = (personalData || []).map((p: any) => ({
            id: p.id,
            raw_id: p.id,
            full_name: p.name,
            source: 'ctc',
            email: p.email,
            phone: p.phone
          }));
          merged = [...merged, ...personalMapped];
        }
      }
      //c.log('Final merged contacts:', merged);
      setContacts(merged);
    } catch (error) {
      console.error('Error loading contacts:', error);
    }
  };

  const loadOpportunities = async (userIds: string[]) => {
    if (!user || !profile) return;
    
    try {
      let query = supabase
        .from('opportunities')
        .select('id, name')
        .neq('status', 'archived')
        .order('name')
        .in("created_by", userIds);

        const { data, error } = await query;
      if (error) throw error;
      setOpportunities(data || []);
    } catch (error) {
      console.error('Error loading opportunities:', error);
      toast({
        title: "Error",
        description: "Failed to load opportunities.",
        variant: "destructive"
      });
    }
  }
  useEffect(() => {
    if (!user || !profile) return;

    const run = async () => {
      try {
        setIsLoading(true);

        // 1) load dropdown options for head/manager (safe to call always)
        await loadManagerFilterOptions();
        

        // 2) Decide effective visible IDs
        let effectiveIds: string[] = [];

        if (profile.role === "account_manager") {
          effectiveIds = [user.id];
        } else {
          if (selectedManager === "me") {
            // ✅ new: only my own calendar
            effectiveIds = [user.id];
          } else if (selectedManager === "all") {
            effectiveIds = await getVisibleUserIds(profile);
          } else {
            effectiveIds = await getSubtreeUserIds(selectedManager);
          }
        }

        setVisibleUserIds(effectiveIds);

        const nameMap = await loadUserNames(effectiveIds);
        await fetchEvents(effectiveIds, nameMap);
        await loadOpportunities(effectiveIds);
        await loadOpportunities(effectiveIds);
      } catch (err) {
        console.error(err);
        toast({
          title: "Error",
          description: "Failed to load calendar data.",
          variant: "destructive",
        });
      } finally {
        setIsLoading(false);
      }
    };

    run();
  }, [user, profile, currentDate, selectedManager]);

  const handleDeleteEvent = async (eventId: string) => {
    try {
      const { error } = await supabase
        .from('sales_activities')
        .delete()
        .eq('id', eventId)
        .eq('created_by', user?.id);

      if (error) throw error;

      toast({
        title: "Success",
        description: "Event deleted successfully!",
      });

      fetchEvents();
    } catch (error) {
      console.error('Error deleting event:', error);
      toast({
        title: "Error",
        description: "Failed to delete event.",
        variant: "destructive",
      });
    }
  };

  const navigateMonth = (direction: 'prev' | 'next') => {
    setCurrentDate(prev => direction === 'prev' ? subMonths(prev, 1) : addMonths(prev, 1));
  };

  const getEventsForDate = (date: Date) => {
    return events.filter(event => 
      isSameDay(parseISO(event.starts_at), date)
    );
  };

  const handleEditActivity = (activity: CalendarEvent) => {
    setSelectedEvent(activity);
    
    // Convert ISO string from database to datetime-local format for input
    const scheduledAtForInput = activity.scheduled_at 
      ? format(new Date(activity.scheduled_at), "yyyy-MM-dd'T'HH:mm")
      : format(new Date(), "yyyy-MM-dd'T'HH:mm");
    
    setNewActivity({
      activity_type: activity.activity_type,
      customer_id: activity.customer_id,
      opportunity_id: activity.opportunity_id,
      // new_opportunity_name: activity.new_opportunity_name,
      scheduled_at: scheduledAtForInput,
      status: activity.status,
      notes: activity.notes
    });
    // setSelectedContactRef(activity.pic_id ? `org:${activity.pic_id}` : "none");
    loadContacts(activity.customer_id);
    setIsAddActivityOpen(true);
  };

  const resetForm = () => {
    setNewActivity({
      activity_type: "call",
      customer_id: "",
      scheduled_at: format(new Date(), "yyyy-MM-dd'T'HH:mm"),
      status: "scheduled",
      notes: ""
    });
    // setSelectedContactRef("none");
    setEditingActivity(null);
    setIsAddActivityOpen(false);
  };    

  const handleSaveActivity = async () => {
    // Only validate required fields: Activity Type, Link to Opportunity, and Scheduled Date & Time
    if (!newActivity.activity_type || !newActivity.opportunity_id || !newActivity.scheduled_at) {
      toast({
        title: "Error",
        description: "Please fill in all required fields: Activity Type, Link to Opportunity, and Scheduled Date & Time.",
        variant: "destructive"
      });
      return;
    }
    //c.log('Saving activity with data:', newActivity, 'Selected Contact Ref:', selectedContactRef);
    try {
      
      const scheduledAtISO = newActivity.scheduled_at 
        ? new Date(newActivity.scheduled_at).toISOString()
        : null;

      if (!scheduledAtISO) {
        toast({
          title: "Error",
          description: "Invalid scheduled date & time.",
          variant: "destructive"
        });
        return;
      }

      const activityData = {
        activity_type: newActivity.activity_type!,
        customer_id: newActivity.customer_id || null,
        opportunity_id: newActivity.opportunity_id || null,
        scheduled_at: scheduledAtISO,
        status: newActivity.status || 'scheduled',
        notes: newActivity.notes || null,
        description: newActivity.description || null,
        created_by: user!.id
      };

      // Get customer name for calendar event (if customer is selected)
      let customerName = 'Unknown Customer';
      if (newActivity.customer_id) {
        const {
          data: customerData
        } = await supabase.from('organizations').select('name').eq('id', newActivity.customer_id).single();
        customerName = customerData?.name || 'Unknown Customer';
      }

      // Create calendar event data
      const activityTypeLabel = newActivity.activity_type === "call" ? "Call" : newActivity.activity_type === "meeting_online" ? "Online Meeting" : newActivity.activity_type === "visit" ? "Visit" : newActivity.activity_type === "go_show" ? "Go Show" : newActivity.activity_type;
      const eventTitle = `${activityTypeLabel} - ${customerName}`;
      const eventDescription = [`Activity: ${activityTypeLabel}`, `Customer: ${customerName}`, newActivity.notes && `Notes: ${newActivity.notes}`].filter(Boolean).join('\n');
      if (editingActivity) {
        const {
          error
        } = await supabase.from('sales_activities').update(activityData).eq('id', editingActivity.id);
        if (error) throw error;

        toast({
          title: "Success",
          description: "Activity updated successfully!"
        });
      } else {
        // //c.log('Inserting activity with data:', activityData);
        const {
          error
        } = await supabase.from('sales_activities').insert([activityData]);
        if (error) throw error;

        toast({
          title: "Success",
          description: "Activity created and added to calendar!"
        });
      }
      resetForm();
      fetchEvents()
      // loadActivities();
    } catch (error) {
      console.error('Error saving activity:', error);
      toast({
        title: "Error",
        description: "Failed to save activity.",
        variant: "destructive"
      });
    }
  };

  const handleDateClick = (date: Date) => {
    setSelectedDate(date);
    // setIsAddModalOpen(true);
  };

  // Generate calendar days
  const monthStart = startOfMonth(currentDate);
  const monthEnd = endOfMonth(currentDate);
  const calendarDays = eachDayOfInterval({ start: monthStart, end: monthEnd });

  // Add padding days to make a complete week grid
  const startPadding = monthStart.getDay();
  const endPadding = 6 - monthEnd.getDay();
  
  

  const paddedDays = [
    ...Array.from({ length: startPadding }, (_, i) => new Date(monthStart.getTime() - (startPadding - i) * 24 * 60 * 60 * 1000)),
    ...calendarDays,
    ...Array.from({ length: endPadding }, (_, i) => new Date(monthEnd.getTime() + (i + 1) * 24 * 60 * 60 * 1000))
  ];

  const eventsForSelectedDay = events.filter(event =>
    isSameDay(parseISO(event.starts_at), selectedDate)
  );

  if (isLoading) {
    return (
      <Card>
        <CardContent className="p-8">
          <div className="flex items-center justify-center">
            <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-primary"></div>
          </div>
        </CardContent>
      </Card>
    );
  }

  return (
    <div className="space-y-6">
      <Card>
        <CardHeader>
          <div className="flex items-center gap-2">
            {(profile?.role === "head" || profile?.role === "manager") && (
              <div className="flex items-center gap-3 ml-2 text-xs text-muted-foreground">
                <div className="flex items-center gap-2">
                  <span className="h-3 w-3 rounded-sm bg-blue-500/30 border border-blue-500/40" />
                  <span>My activities</span>
                </div>
                <div className="flex items-center gap-2">
                  <span className="h-3 w-3 rounded-sm bg-red-500/20 border border-red-500/30" />
                  <span>Team activities</span>
                </div>
              </div>
            )}
            {(profile?.role === "head" || profile?.role === "manager") && (
              <Select value={selectedManager} onValueChange={setSelectedManager}>
                <SelectTrigger className="w-[260px]">
                  <SelectValue placeholder="Filter by user" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="me">Me only</SelectItem>

                  <SelectItem value="all">
                    {profile.role === "head" ? "All (My Org)" : "All (My Team)"}
                  </SelectItem>

                  {managerOptions.map((opt) => (
                    <SelectItem key={opt.value} value={opt.value}>
                      {opt.label}{opt.role ? ` — ${opt.role}` : ""}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            )}

            <Button onClick={() => setIsAddModalOpen(true)}>
              <Plus className="h-4 w-4 mr-2" />
              Add Event
            </Button>
          </div>
        </CardHeader>
        <CardContent>
          {/* Calendar Header */}
          <div className="flex items-center justify-between mb-6">
            <Button variant="outline" size="sm" onClick={() => navigateMonth('prev')}>
              <ChevronLeft className="h-4 w-4" />
            </Button>
            <h2 className="text-xl font-semibold">
              {format(currentDate, 'MMMM yyyy')}
            </h2>
            <Button variant="outline" size="sm" onClick={() => navigateMonth('next')}>
              <ChevronRight className="h-4 w-4" />
            </Button>
          </div>

          {/* Calendar Grid */}
          <div className="grid grid-cols-7 gap-2">
            {/* Day Headers */}
            {['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].map(day => (
              <div key={day} className="p-2 text-center text-sm font-medium text-muted-foreground">
                {day}
              </div>
            ))}

            {/* Calendar Days */}
            {paddedDays.map((date, index) => {
              const dayEvents = getEventsForDate(date);
              const isCurrentMonth = isSameMonth(date, currentDate);
              // const isCurrentDay = isToday(date);
              const isSelectedDay = isSameDay(date, selectedDate);
              const isTodayDay = isToday(date);

              return (
                <div
                key={index}
                className={`
                  min-h-[100px] p-2 border rounded-lg cursor-pointer hover:bg-muted/50 transition-colors
                  ${!isCurrentMonth ? 'text-muted-foreground bg-muted/20' : ''}
                  ${isSelectedDay ? 'bg-primary/10 border-primary' : ''}
                  ${!isSelectedDay && isTodayDay ? 'bg-muted border-muted-foreground/40' : ''}
                `}
                onClick={() => handleDateClick(date)}
              >
                  <div className={`text-sm font-medium mb-1 ${isSelectedDay ? 'text-primary' : ''}`}>
                    {format(date, 'd')}
                  </div>
                  
                  {/* Events for this day */}
                  <div className="space-y-1">
                    {dayEvents.slice(0, 2).map((event) => (
                      <div
                        key={event.id}
                        className="group relative"
                        onClick={(e) => {
                          e.stopPropagation();
                          setSelectedEvent({
                            ...event,
                            owner_name: event.owner_name ?? userNameMap[event.created_by] ?? null,
                          });
                          setIsDetailModalOpen(true);
                        }}
                      >
                        <div className={`text-xs p-1 rounded truncate cursor-pointer transition-colors ${eventClassName(event)}`}>
                          <div className="flex items-center justify-between">
                            <span className="truncate">
                              {format(parseISO(event.starts_at), 'HH:mm')} {event.subject}
                            </span>
                            <DropdownMenu>
                              <DropdownMenuTrigger asChild>
                                <Button 
                                  variant="ghost" 
                                  size="sm" 
                                  className="h-4 w-4 p-0 opacity-0 group-hover:opacity-100 transition-opacity"
                                  onClick={(e) => e.stopPropagation()}
                                >
                                  <MoreHorizontal className="h-3 w-3" />
                                </Button>
                              </DropdownMenuTrigger>
                              <DropdownMenuContent align="end">
                                <DropdownMenuItem
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    setSelectedEvent({
                                      ...event,
                                      owner_name: event.owner_name ?? userNameMap[event.created_by] ?? null,
                                    });
                                    setIsDetailModalOpen(true);
                                  }}
                                >
                                  <FileText className="mr-2 h-3 w-3" />
                                  View Details
                                </DropdownMenuItem>
                                {canEditEvent(event) && (
                                  <>
                                    <DropdownMenuItem
                                      onClick={(e) => {
                                        if (!canEditEvent(event)) return;
                                        e.stopPropagation();
                                        setEditingActivity(event);
                                        setSelectedEvent({
                                          ...event,
                                          owner_name: event.owner_name ?? userNameMap[event.created_by] ?? null,
                                        });
                                        setIsEditEventOpen(true);
                                      }}
                                    >
                                      <Edit className="mr-2 h-3 w-3" />
                                      Edit
                                    </DropdownMenuItem>

                                    <DropdownMenuItem
                                      className="text-destructive"
                                      onClick={(e) => {
                                        e.stopPropagation();
                                        handleDeleteEvent(event.id);
                                      }}
                                    >
                                      <Trash2 className="mr-2 h-3 w-3" />
                                      Delete
                                    </DropdownMenuItem>
                                  </>
                                )}
                              </DropdownMenuContent>
                            </DropdownMenu>
                          </div>
                          {event.location && (
                            <div className="flex items-center mt-1 text-xs opacity-75">
                              <MapPin className="h-2 w-2 mr-1" />
                              <span className="truncate">{event.location}</span>
                            </div>
                          )}
                        </div>
                      </div>
                    ))}
                    {dayEvents.length > 2 && (
                      <div className="text-xs text-muted-foreground">
                        +{dayEvents.length - 2} more
                      </div>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </CardContent>
      </Card>
      
      {/* Dialog box open for Add or Edit activity */}
      

      {/* Today's Events */}
      {eventsForSelectedDay.length > 0 && (
        <Card>
          <CardHeader>
            <CardTitle className="text-lg">{isToday(selectedDate) ? "Today's Events" : format(selectedDate, "MMMM d, yyyy")}</CardTitle>
          </CardHeader>
          <CardContent>
            <div className="space-y-3">
              {eventsForSelectedDay.map(event => (
                  <div 
                    key={event.id} 
                    className={`flex items-center justify-between p-3 border rounded-lg cursor-pointer transition-colors ${
                      isMyEvent(event) ? "border-blue-500/30 hover:bg-blue-500/5" : "border-red-500/20 hover:bg-red-500/5"
                    }`}
                    onClick={() => {
                      setSelectedEvent({
                        ...event,
                        owner_name: event.owner_name ?? userNameMap[event.created_by] ?? null,
                      });
                      setIsDetailModalOpen(true);
                    }}
                  >
                    <div className="flex-1">
                      <div className="flex items-center space-x-3">
                        <Badge variant="outline">
                          <Clock className="h-3 w-3 mr-1" />
                          {format(parseISO(event.starts_at), 'HH:mm')}
                        </Badge>
                        <h4 className="font-medium">{event.subject}</h4>
                        {event.type && (
                          <Badge variant="secondary">{event.type}</Badge>
                        )}
                      </div>
                      {event.opportunity_name && (
                        <div className="flex items-center mt-1 text-sm text-blue-600 font-medium">
                          {event.opportunity_name}
                        </div>
                      )}
                      <div className="text-sm">
                        <div className="text-muted-foreground">
                          {event.owner_name || "Unknown"}
                        </div>
                      </div>
                      {event.location && (
                        <div className="flex items-center mt-1 text-sm text-muted-foreground">
                          <MapPin className="h-3 w-3 mr-1" />
                          {event.location}
                        </div>
                      )}
                      {event.description && (
                        <p className="text-sm text-muted-foreground mt-1 line-clamp-2">{event.description}</p>
                      )}
                    </div>
                    <DropdownMenu>
                      <DropdownMenuTrigger asChild>
                        <Button 
                          variant="ghost" 
                          size="sm"
                          onClick={(e) => e.stopPropagation()}
                        >
                          <MoreHorizontal className="h-4 w-4" />
                        </Button>
                      </DropdownMenuTrigger>
                      <DropdownMenuContent align="end">
                        <DropdownMenuItem
                          onClick={(e) => {
                            e.stopPropagation();
                            setSelectedEvent({
                              ...event,
                              owner_name: event.owner_name ?? userNameMap[event.created_by] ?? null,
                            });
                            setIsDetailModalOpen(true);
                          }}
                        >
                          <FileText className="mr-2 h-4 w-4" />
                          View Details
                        </DropdownMenuItem>
                        {canEditEvent(event) && (
                          <>
                            <DropdownMenuItem
                              onClick={(e) => {
                                if (!canEditEvent(event)) return;
                                e.stopPropagation();
                                setEditingActivity(event);
                                setSelectedEvent({
                                  ...event,
                                  owner_name: event.owner_name ?? userNameMap[event.created_by] ?? null,
                                });
                                setIsEditEventOpen(true);
                              }}
                            >
                              <Edit className="mr-2 h-3 w-3" />
                              Edit
                            </DropdownMenuItem>

                            <DropdownMenuItem
                              className="text-destructive"
                              onClick={(e) => {
                                e.stopPropagation();
                                handleDeleteEvent(event.id);
                              }}
                            >
                              <Trash2 className="mr-2 h-3 w-3" />
                              Delete
                            </DropdownMenuItem>
                          </>
                        )}
                      </DropdownMenuContent>
                    </DropdownMenu>
                  </div>
                ))}
            </div>
          </CardContent>
        </Card>
      )}

      {/* ADD modal */}
      <AddEventModal
        isOpen={isAddModalOpen}
        onClose={() => {
          setIsAddModalOpen(false);
          setSelectedDate(undefined);
        }}
        onEventAdded={fetchEvents}
        selectedDate={selectedDate}
        eventToEdit={null}
      />

      {/* EDIT modal */}
      <AddEventModal
        isOpen={isEditEventOpen}
        onClose={() => {
          setIsEditEventOpen(false);
          setEditingActivity(null);
        }}
        onEventAdded={fetchEvents}
        eventToEdit={editingActivity}
      />

      <EventDetailModal
        isOpen={isDetailModalOpen}
        onClose={() => {
          setIsDetailModalOpen(false);
          setSelectedEvent(null);
        }}
        event={selectedEvent}
        
        onDelete={selectedEvent && canEditEvent(selectedEvent) ? handleDeleteEvent : undefined}
        onEdit={
          selectedEvent && canEditEvent(selectedEvent)
            ? (event) => {
                setEditingActivity(event);
                setSelectedEvent({
                  ...event,
                  owner_name: event.owner_name ?? userNameMap[event.created_by] ?? null,
                });
                setIsEditEventOpen(true);
              }
            : undefined
        }
      />
    </div>
  );
};