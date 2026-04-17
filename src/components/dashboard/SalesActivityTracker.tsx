import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { useState, useEffect} from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { Plus, Search, Edit, Trash2, Check, X, TrendingUp, Phone, Video, MapPin, CheckCircle, Clock, XCircle } from "lucide-react";
import { format, startOfWeek, endOfWeek, isWithinInterval } from "date-fns";
import { useToast } from "@/hooks/use-toast";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/hooks/useAuth";
import { useProfile } from "@/hooks/useProfile";
// Narrow row type used when interacting with the `sales_activities` table.
// This helps avoid excessive generic type instantiation while keeping fields explicit.
type SalesActivityRow = {
  id: string;
  activity_type: string;
  customer_id: string | null;
  pic_id: string | null;
  opportunity_id: string | null;
  new_opportunity_name: string | null;
  scheduled_at: string | null;
  status: string;
  notes: string | null;
  description: string | null;
  mom_text: string | null;
  mom_added_at: string | null;
  created_by: string;
  created_at: string;
  due_at: string | null;
};
interface SalesActivity {
  id: string;
  activity_type: "call" | "meeting_online" | "visit" | "go_show";
  customer_id: string;
  customer_name?: string;
  // pic_id?: string;
  // pic_name?: string;
  opportunity_id?: string;
  opportunity_name?: string;
  new_opportunity_name?: string;
  scheduled_at: string | null;
  status: "scheduled" | "done" | "canceled";
  notes?: string;
  description: string | null;
  mom_text?: string;
  mom_added_at?: string;
  created_by: string;
  created_at: string;
  due_at: string | null;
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
export function SalesActivityTracker() {
  // Use a loosely-typed alias for Supabase to avoid TS overload issues
  // for tables that may not be present in generated Database types.
  const sb = supabase as any;
  const [activities, setActivities] = useState<SalesActivity[]>([]);
  const [organizations, setOrganizations] = useState<Organization[]>([]);
  const [contacts, setContacts] = useState<Contact[]>([]);
  const [opportunities, setOpportunities] = useState<Opportunity[]>([]);
  const [isAddActivityOpen, setIsAddActivityOpen] = useState(false);
  const [editingActivity, setEditingActivity] = useState<SalesActivity | null>(null);
  const [editingMom, setEditingMom] = useState<{
    id: string;
    mom_text: string;
  } | null>(null);
  const [searchQuery, setSearchQuery] = useState("");
  const [filterType, setFilterType] = useState<string>("all");
  const [filterStatus, setFilterStatus] = useState<string>("all");
  const [dateFilter, setDateFilter] = useState<string>("all");
  const [loading, setLoading] = useState(true);
  const [newActivity, setNewActivity] = useState<Partial<SalesActivity>>({
    activity_type: "call",
    customer_id: "",
    scheduled_at: format(new Date(), "yyyy-MM-dd'T'HH:mm"),
    status: "scheduled",
    notes: ""
  });
  const [selectedContactRef, setSelectedContactRef] = useState<string>("none");
  const {
    toast
  } = useToast();
  const {
    user
  } = useAuth();
  const { profile } = useProfile();
  const location = useLocation();
  const navigate = useNavigate();
  type AssigneeMode = "my" | "manager" | "custom";

  const [assigneeMode, setAssigneeMode] = useState<AssigneeMode>("my");

  // selectedManager: "all" means “all visible from current user”,
  // otherwise a specific manager user_id
  const [selectedManager, setSelectedManager] = useState<string>("all");

  // checkbox picks (user_id list)
  const [selectedUserIds, setSelectedUserIds] = useState<Set<string>>(new Set());

  // date range (replace your old “dateRange”; you already have dateFilter for quick)
  const [startDate, setStartDate] = useState<Date>(() => startOfWeek(new Date()));
  const [endDate, setEndDate] = useState<Date>(() => endOfWeek(new Date()));

  // for UI listing: visible users + managers
  const [visibleUsers, setVisibleUsers] = useState<Array<{ user_id: string; full_name: string | null; role: string | null }>>([]);

  const role = (profile?.role || "").toLowerCase();

  // who can see the "user management filter" block at all
  const canSeeUserManagementFilters = role === "head" || role === "manager";

  // only head can use "By Manager"
  const canUseByManager = role === "head";

  // head + manager can use custom checkbox selection
  const canUseCustomAssignee = role === "head" || role === "manager";



  // Open Add Activity dialog when coming from Quick Action
  useEffect(() => {
    const params = new URLSearchParams(location.search);
    if (params.get('quick') === 'add-activity') {
      setIsAddActivityOpen(true);
      // Clean the URL after opening
      navigate('/activities', { replace: true });
    }
  }, [location.search, navigate]);

  // Load data on component mount
  useEffect(() => {
    if (user && profile) {
      loadActivities();
      loadOrganizations();
      loadContacts();
      loadOpportunities();

      // Only needed if user can use custom/manager filters
      if (canSeeUserManagementFilters) {
        loadVisibleUsers();
      }
    }
  }, [user, profile]);


  useEffect(() => {
    if (!user || !profile) return;
    loadActivities();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [assigneeMode, selectedManager, selectedUserIds, startDate, endDate, dateFilter]);


  useEffect(() => {
    if (assigneeMode === "my") {
      setSelectedManager("all");
      setSelectedUserIds(new Set());
    }
  }, [assigneeMode]);

  useEffect(() => {
    if (!profile || !user) return;

    // If user can't see management filters at all, force "my"
    if (!canSeeUserManagementFilters) {
      if (assigneeMode !== "my") setAssigneeMode("my");
      if (selectedManager !== "all") setSelectedManager("all");
      if (selectedUserIds.size) setSelectedUserIds(new Set());
      return;
    }

    // If user is manager (not head), they must NOT use "manager" mode
    if (!canUseByManager && assigneeMode === "manager") {
      setAssigneeMode("my");
      setSelectedManager("all");
    }

    // If custom is not allowed (future-proof), force back
    if (!canUseCustomAssignee && assigneeMode === "custom") {
      setAssigneeMode("my");
      if (selectedUserIds.size) setSelectedUserIds(new Set());
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [profile, user, role]);



  const loadVisibleUsers = async () => {
    if (!user) return;

    try {
      const visibleIds = await getAllDownstreamUserIds(user.id);

      const { data, error } = await supabase
        .from("company_structure")
        .select("user_id, full_name, role")
        .in("user_id", visibleIds);

      if (error) throw error;

      setVisibleUsers((data || []).map(d => ({
        user_id: d.user_id,
        full_name: d.full_name ?? null,
        role: d.role ?? null,
      })));
    } catch (e) {
      console.error("loadVisibleUsers error:", e);
    }
  };


  async function getAllDownstreamUserIds(rootUserId: string): Promise<string[]> {
    // BFS over company_hierarchy: manager_id -> user_id
    const visited = new Set<string>();
    const queue: string[] = [rootUserId];
    visited.add(rootUserId);

    while (queue.length) {
      const managerId = queue.shift()!;

      const { data, error } = await supabase
        .from("company_hierarchy")
        .select("user_id")
        .eq("manager_id", managerId);

      if (error) throw error;

      for (const row of data || []) {
        const uid = row.user_id as string | null;
        if (uid && !visited.has(uid)) {
          visited.add(uid);
          queue.push(uid);
        }
      }
    }

    return Array.from(visited);
  }

  async function getTeamUserIdsForSelectedManager(params: {
    currentUserId: string;
    selectedManagerId: string | "all";
  }): Promise<string[]> {
    const { currentUserId, selectedManagerId } = params;

    // Always start from what the current user is allowed to see:
    const visibleFromCurrent = await getAllDownstreamUserIds(currentUserId);

    if (selectedManagerId === "all") {
      return visibleFromCurrent;
    }

    // If user picks a manager, scope to that manager’s subtree,
    // but keep it safe: only if the manager is in the visible set
    if (!visibleFromCurrent.includes(selectedManagerId)) {
      // Not visible → fallback to current user only (safe)
      return [currentUserId];
    }

    return await getAllDownstreamUserIds(selectedManagerId);
  }


  const loadActivities = async () => {
    if (!user || !profile) return;
    try {
      // Determine which user IDs to fetch activities for (role-safe)
      let userIds: string[] = [user.id];

      // If role isn't head/manager, ALWAYS force "my"
      if (!canSeeUserManagementFilters) {
        userIds = [user.id];
      } else if (assigneeMode === "my") {
        userIds = [user.id];
      } else if (assigneeMode === "manager") {
        // Only head can use "By Manager"
        if (!canUseByManager) {
          userIds = [user.id];
        } else {
          userIds = await getTeamUserIdsForSelectedManager({
            currentUserId: user.id,
            selectedManagerId: selectedManager as any,
          });
        }
      } else if (assigneeMode === "custom") {
        // head + manager can use custom
        if (!canUseCustomAssignee) {
          userIds = [user.id];
        } else {
          const ids = Array.from(selectedUserIds);
          userIds = ids.length ? ids : [user.id]; // safety fallback
        }
      }


      // Query directly from sales_activities table
      // Use simple select without relationship syntax to avoid PostgREST issues
      let query = sb
        .from("sales_activities")
        .select("*");

      // created_by filter
      if (userIds.length > 0) {
        query = query.in("created_by", userIds);
      }

      // ✅ no scheduled_at / due_at constraints at all
      // ✅ no date range filtering at all

      // ✅ stable ordering (newest -> oldest)
      query = query.order("created_at", { ascending: false });

      // ✅ Only for All Time: cap results at 100
      if (dateFilter === "all") {
        query = query.limit(100);
      }

      const { data: activitiesData, error }: { data: SalesActivityRow[] | null; error: any } = await query;

      
      // If successful, fetch related data separately
      if (!error && activitiesData && activitiesData.length > 0) {
        // Get unique customer_ids, pic_ids, and opportunity_ids
        const customerIds = [...new Set(activitiesData.map(a => a.customer_id).filter(Boolean))];
        // const picIds = [...new Set(activitiesData.map(a => a.created_by).filter(Boolean))];
        const opportunityIds = [...new Set(activitiesData.map(a => a.opportunity_id).filter(Boolean))];
        
        // Fetch related data
        const [orgsResult,  oppsResult] = await Promise.all([
          customerIds.length > 0 ? sb.from('organizations').select('id, name').in('id', customerIds) : { data: [] },
          // picIds.length > 0 ? sb.from('organization_contacts').select('id, full_name').in('id', picIds) : { data: [] },
          opportunityIds.length > 0 ? sb.from('opportunities').select('id, name').in('id', opportunityIds) : { data: [] }
        ]);
        
        // Create lookup maps
        const orgsMap = new Map((orgsResult.data || []).map(o => [o.id, o]));
        // const contactsMap = new Map((contactsResult.data || []).map(c => [c.id, c]));
        const oppsMap = new Map((oppsResult.data || []).map(o => [o.id, o]));
        
        // Map activities with related data
        const data = (activitiesData || []).map((activity: SalesActivityRow) => ({
          ...activity,
          organizations: activity.customer_id ? orgsMap.get(activity.customer_id) as Organization | undefined : null,
          // organization_contacts: activity.pic_id ? contactsMap.get(activity.pic_id) : null,
          opportunities: activity.opportunity_id ? oppsMap.get(activity.opportunity_id) as Opportunity | undefined : null
        }));
        
        //c.log('Loaded activities with related data:', data);

        // Continue with mapped data
        const mappedActivities: SalesActivity[] = data.map(activity => ({
          id: activity.id,
          activity_type: activity.activity_type as SalesActivity["activity_type"],
          customer_id: activity.customer_id,
          customer_name: activity.organizations?.name,
          // pic_id: activity.pic_id,
          // pic_name: activity.organization_contacts?.full_name,
          opportunity_id: activity.opportunity_id,
          opportunity_name: activity.opportunities?.name,
          new_opportunity_name: activity.new_opportunity_name,
          scheduled_at: activity.scheduled_at,
          status: activity.status as SalesActivity["status"],
          notes: activity.notes,
          description: activity.description,
          mom_text: activity.mom_text,
          mom_added_at: activity.mom_added_at,
          created_by: activity.created_by,
          created_at: activity.created_at,
          due_at: activity.due_at
        }));
        setActivities(mappedActivities);
        return;
      }
      
      // Fallback to legacy table if sales_activities table is missing
      if (error && (error.code === '42P01' || (error.message || '').includes('sales_activities'))) {
        let legacyQuery = sb
          .from('sales_activity')
          .select('*')
          .in('user_id', userIds)
          .order('created_at', { ascending: false });
        if (dateFilter === "all") {
          legacyQuery = legacyQuery.limit(100);
        }
        const { data: legacyData, error: legacyError } = await legacyQuery;
        if (legacyError) throw legacyError;

        const mappedActivities: SalesActivity[] = (legacyData || []).map((activity: any) => ({
          id: activity.id,
          activity_type: activity.activity_type,
          customer_id: activity.customer_id || '',
          customer_name: activity.customer_name,
          pic_id: undefined,
          pic_name: undefined,
          opportunity_id: undefined,
          opportunity_name: undefined,
          new_opportunity_name: undefined,
          scheduled_at: activity.scheduled_at || activity.activity_time || activity.created_at,
          status: 'done',
          notes: activity.notes,
          description: activity.description || null,
          mom_text: undefined,
          mom_added_at: undefined,
          created_by: activity.user_id,
          created_at: activity.created_at || activity.activity_time,
          due_at: activity.due_at || null
        }));
        setActivities(mappedActivities);
        return;
      }

      if (error) {
        console.error('Error loading activities:', error);
        throw error;
      }
    } catch (error) {
      console.error('Error loading activities:', error);
      toast({
        title: "Error",
        description: "Failed to load activities.",
        variant: "destructive"
      });
    } finally {
      setLoading(false);
    }
  };
  const loadOrganizations = async () => {
    try {
      const {
        data,
        error
      } = await supabase.from('organizations').select('id, name').eq('is_active', true).order('name');
      if (error) throw error;
      setOrganizations(data || []);
    } catch (error) {
      console.error('Error loading organizations:', error);
    }
  };
  const loadContacts = async (organizationId?: string) => {
    try {
      // Load organization contacts
      let orgQuery = sb.from('organization_contacts').select('id, full_name').eq('is_active', true);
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

      // Load personal contacts for this organization by matching company name
      if (organizationId && user) {
        const orgName = organizations.find(o => o.id === organizationId)?.name;
        if (orgName) {
          const {
            data: personalData,
            error: personalError
          } = await sb.from('contacts').select('id, name, email, phone').eq('company', orgName).eq('user_id', user.id).order('name');
          if (personalError) throw personalError;
          const personalMapped: Contact[] = (personalData || []).map((p: any) => ({
            id: `ctc:${p.id}`,
            raw_id: p.id,
            full_name: p.name,
            source: 'ctc',
            email: p.email,
            phone: p.phone
          }));
          merged = [...merged, ...personalMapped];
        }
      }
      setContacts(merged);
    } catch (error) {
      console.error('Error loading contacts:', error);
    }
  };
  const loadOpportunities = async () => {
    if (!user || !profile) return;
    
    try {
      let query = supabase
        .from('opportunities')
        .select('id, name')
        .neq('status', 'archived')
        .order('name');

      // Apply role-based filtering
      if (profile.role === 'account_manager' || profile.role === 'staff') {
        // Account managers and sales see only their own opportunities
        query = query.eq('owner_id', user.id);
      } else if (profile.role === 'manager') {
        // Managers see opportunities from their team members
        let teamUserIds: string[] = [];

        // PRIORITY 1: Query users with explicit manager_id assignment
        const { data: managerAssignedUsers } = await supabase
          .from('user_profiles')
          .select('user_id')
          .in('role', ['account_manager', 'sales', 'staff'] as any)
          .eq('is_active', true)
          .eq('manager_id', profile.id);

        if (managerAssignedUsers && managerAssignedUsers.length > 0) {
          const assignedIds = managerAssignedUsers.map((u: any) => u.user_id).filter(Boolean);
          teamUserIds = [...teamUserIds, ...assignedIds];
        }

        // PRIORITY 2: Query users in same entity + division (fallback)
        if (profile.entity_id && profile.division_id) {
          const { data: teamUsers } = await supabase
            .from('user_profiles')
            .select('user_id')
            .in('role', ['account_manager', 'sales', 'staff'] as any)
            .eq('is_active', true)
            .eq('entity_id', profile.entity_id)
            .eq('division_id', profile.division_id);

          if (teamUsers && teamUsers.length > 0) {
            const teamIds = teamUsers.map((u: any) => u.user_id).filter(Boolean);
            // Merge and deduplicate
            const existingIds = new Set(teamUserIds);
            const newIds = teamIds.filter((id: string) => !existingIds.has(id));
            teamUserIds = [...teamUserIds, ...newIds];
          }
        }

        // Include manager's own opportunities
        if (!teamUserIds.includes(user.id)) {
          teamUserIds.push(user.id);
        }

        if (teamUserIds.length > 0) {
          query = query.in('owner_id', teamUserIds);
        } else {
          // If no team members found, only show manager's own opportunities
          query = query.eq('owner_id', user.id);
        }
      } else if (profile.role === 'head' && profile.entity_id && profile.division_id) {
        // Head sees opportunities from their team (same entity + division)
        const { data: teamUsers } = await supabase
          .from('user_profiles')
          .select('user_id')
          .eq('entity_id', profile.entity_id)
          .eq('division_id', profile.division_id)
          .in('role', ['account_manager', 'sales', 'staff'] as any);

        if (teamUsers && teamUsers.length > 0) {
          const userIds = teamUsers.map((u: any) => u.user_id).filter(Boolean);
          if (userIds.length > 0) {
            query = query.in('owner_id', userIds);
          }
        }
      }
      // Admins see all opportunities (no filter applied)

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
  };
  const getActivityIcon = (type: string) => {
    switch (type) {
      case "call":
        return Phone;
      case "meeting_online":
        return Video;
      case "visit":
        return MapPin;
      case "go_show":
        return TrendingUp;
      default:
        return Phone;
    }
  };
  const getStatusIcon = (status: string) => {
    switch (status) {
      case "done":
        return CheckCircle;
      case "canceled":
        return XCircle;
      case "scheduled":
      default:
        return Clock;
    }
  };
  const getActivityBadgeColor = (type: string) => {
    const variants = {
      call: "bg-sky-50 text-sky-700 border-sky-200 hover:bg-sky-100",
      meeting_online: "bg-violet-50 text-violet-700 border-violet-200 hover:bg-violet-100",
      visit: "bg-emerald-50 text-emerald-700 border-emerald-200 hover:bg-emerald-100",
      go_show: "bg-orange-50 text-orange-700 border-orange-200 hover:bg-orange-100"
    };
    return variants[type as keyof typeof variants] || variants.call;
  };
  const getStatusBadgeColor = (status: string) => {
    const variants = {
      scheduled: "bg-amber-50 text-amber-700 border-amber-200",
      done: "bg-emerald-50 text-emerald-700 border-emerald-200",
      canceled: "bg-red-50 text-red-700 border-red-200"
    };
    return variants[status as keyof typeof variants] || variants.scheduled;
  };

  // Calculate weekly activities
  const thisWeekStart = startOfWeek(new Date());
  const thisWeekEnd = endOfWeek(new Date());
  const getActivityDate = (a: SalesActivity) => a.scheduled_at ?? a.due_at ?? a.created_at;
  


  const thisWeekActivities = activities.filter(a =>
    isWithinInterval(new Date(getActivityDate(a)), { start: thisWeekStart, end: thisWeekEnd })
  );

  const filteredActivities = activities.filter(activity => {
    const q = searchQuery.trim().toLowerCase();
    const matchesSearch =
      q === ""
        ? true
        : [
            activity.customer_name,
            activity.notes,
            activity.opportunity_name,
            activity.description,
          ]
            .filter(Boolean)
            .some((v) => String(v).toLowerCase().includes(q));

    const matchesTypeFilter = filterType === "all" || activity.activity_type === filterType;
    const matchesStatusFilter = filterStatus === "all" || activity.status === filterStatus;
    let matchesDateFilter = true;
    const activityDate = new Date(getActivityDate(activity));
    if (dateFilter === "today") {
      matchesDateFilter = format(activityDate, "yyyy-MM-dd") === format(new Date(), "yyyy-MM-dd");
    } else if (dateFilter === "week") {
      matchesDateFilter = isWithinInterval(activityDate, { start: thisWeekStart, end: thisWeekEnd });
    }

    return matchesSearch && matchesTypeFilter && matchesStatusFilter && matchesDateFilter;
  });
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
      // Resolve selected contact to organization_contacts.pic_id (optional)
      let picIdToUse: string | null = null;
      if (selectedContactRef && selectedContactRef !== "none" && newActivity.customer_id) {
        if (selectedContactRef.startsWith("org:")) {
          picIdToUse = selectedContactRef.replace("org:", "");
        } else if (selectedContactRef.startsWith("ctc:")) {
          const selected = contacts.find(c => c.id === selectedContactRef);
          if (selected && newActivity.customer_id) {
            const {
              data: existing,
              error: existErr
            } = await supabase.from('organization_contacts').select('id').eq('organization_id', newActivity.customer_id).eq('full_name', selected.full_name).maybeSingle();
            if (existErr) throw existErr;
            if (existing?.id) {
              picIdToUse = existing.id;
            } else {
              const {
                data: inserted,
                error: insertErr
              } = await supabase.from('organization_contacts').insert([{
                organization_id: newActivity.customer_id,
                full_name: selected.full_name,
                email: selected.email || null,
                phone: selected.phone || null,
                is_primary: false,
                is_active: true,
                created_by: user!.id
              }]).select('id').single();
              if (insertErr) throw insertErr;
              picIdToUse = inserted.id;
            }
          }
        }
      }
      // Convert datetime-local format to ISO string for database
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
        } = await sb.from('organizations').select('name').eq('id', newActivity.customer_id).single();
        customerName = customerData?.name || 'Unknown Customer';
      }

      // Create calendar event data
      const activityTypeLabel = newActivity.activity_type === "call" ? "Call" : newActivity.activity_type === "meeting_online" ? "Online Meeting" : newActivity.activity_type === "visit" ? "Visit" : newActivity.activity_type === "go_show" ? "Go Show" : newActivity.activity_type;
      const eventTitle = `${activityTypeLabel} - ${customerName}`;
      const eventDescription = [`Activity: ${activityTypeLabel}`, `Customer: ${customerName}`, newActivity.notes && `Notes: ${newActivity.notes}`].filter(Boolean).join('\n');
      if (editingActivity) {
        const {
          error
        } = await sb.from('sales_activities').update(activityData).eq('id', editingActivity.id);
        if (error) throw error;

        toast({
          title: "Success",
          description: "Activity updated successfully!"
        });
      } else {
        //c.log('Inserting activity with data:', activityData);
        const {
          error
        } = await sb.from('sales_activities').insert([activityData]);
        if (error) throw error;

        toast({
          title: "Success",
          description: "Activity created and added to calendar!"
        });
      }
      resetForm();
      loadActivities();
    } catch (error) {
      console.error('Error saving activity:', error);
      toast({
        title: "Error",
        description: "Failed to save activity.",
        variant: "destructive"
      });
    }
  };
  const handleDeleteActivity = async (id: string) => {
    try {
      const {
        error
      } = await sb.from('sales_activities').delete().eq('id', id);
      if (error) throw error;

      toast({
        title: "Success",
        description: "Activity deleted successfully!"
      });
      loadActivities();
    } catch (error) {
      console.error('Error deleting activity:', error);
      toast({
        title: "Error",
        description: "Failed to delete activity.",
        variant: "destructive"
      });
    }
  };
  const handleEditActivity = (activity: SalesActivity) => {
    setEditingActivity(activity);
    
    // Convert ISO string from database to datetime-local format for input
    const scheduledAtForInput = activity.scheduled_at 
      ? format(new Date(activity.scheduled_at), "yyyy-MM-dd'T'HH:mm")
      : format(new Date(), "yyyy-MM-dd'T'HH:mm");
    
    setNewActivity({
      activity_type: activity.activity_type,
      customer_id: activity.customer_id,
      opportunity_id: activity.opportunity_id,
      new_opportunity_name: activity.new_opportunity_name,
      scheduled_at: scheduledAtForInput,
      status: activity.status,
      notes: activity.notes
    });
    // setSelectedContactRef(activity.pic_id ? `org:${activity.pic_id}` : "none");
    loadContacts(activity.customer_id);
    setIsAddActivityOpen(true);
  };
  const handleUpdateStatus = async (id: string, newStatus: "scheduled" | "done" | "canceled") => {
    try {
      // If marking a visit as done, check if MOM is provided
      if (newStatus === "done") {
        const activity = activities.find(a => a.id === id);
        if (activity?.activity_type === "visit" && !activity.mom_text?.trim()) {
          toast({
            title: "Minutes of Meeting Required",
            description: "Please add Minutes of Meeting before marking the visit as done.",
            variant: "destructive"
          });
          // Automatically open MOM editor
          setEditingMom({
            id: activity.id,
            mom_text: ""
          });
          return;
        }
      }
      const {
        error
      } = await sb.from('sales_activities').update({
        status: newStatus
      }).eq('id', id);
      if (error) throw error;
      toast({
        title: "Success",
        description: `Activity marked as ${newStatus}!`
      });
      loadActivities();
    } catch (error) {
      console.error('Error updating status:', error);
      toast({
        title: "Error",
        description: "Failed to update activity status.",
        variant: "destructive"
      });
    }
  };
  const handleEditMom = (activity: SalesActivity) => {
    setEditingMom({
      id: activity.id,
      mom_text: activity.mom_text || ""
    });
  };
  const handleSaveMom = async () => {
    if (!editingMom) return;
    try {
      const {
        error
      } = await sb.from('sales_activities').update({
        mom_text: editingMom.mom_text,
        mom_added_at: new Date().toISOString()
      }).eq('id', editingMom.id);
      if (error) throw error;
      setEditingMom(null);
      toast({
        title: "Success",
        description: "Minutes of Meeting updated successfully!"
      });
      loadActivities();
    } catch (error) {
      console.error('Error updating MOM:', error);
      toast({
        title: "Error",
        description: "Failed to update Minutes of Meeting.",
        variant: "destructive"
      });
    }
  };
  const handleCancelEditMom = () => {
    setEditingMom(null);
  };
  const resetForm = () => {
    setNewActivity({
      activity_type: "call",
      customer_id: "",
      scheduled_at: format(new Date(), "yyyy-MM-dd'T'HH:mm"),
      status: "scheduled",
      notes: ""
    });
    setSelectedContactRef("none");
    setEditingActivity(null);
    setIsAddActivityOpen(false);
  };
  const getActivityTypeLabel = (type: string) => {
    switch (type) {
      case "call":
        return "Call";
      case "meeting_online":
        return "Online Meeting";
      case "visit":
        return "Visit";
      case "go_show":
        return "Go Show";
      default:
        return type;
    }
  };
  if (loading) {
    return <div className="flex items-center justify-center p-8">Loading activities...</div>;
  }
  return <div className="space-y-6">
      {/* Header with Weekly Summary */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div className="flex items-center gap-4">
          <Badge className="bg-primary/10 text-primary border-primary/20 flex items-center gap-1">
            <TrendingUp className="h-3 w-3" />
            {thisWeekActivities.length} this week
          </Badge>
        </div>
        
        {/* Dialog box open for Add or Edit activity */}
        <Dialog open={isAddActivityOpen} onOpenChange={setIsAddActivityOpen}>
          <DialogTrigger asChild>
            <Button className="bg-primary text-primary-foreground hover:bg-primary/90">
              <Plus className="h-4 w-4 mr-2" />
              Add Activity
            </Button>
          </DialogTrigger>
          <DialogContent className="sm:max-w-lg max-h-[90vh] overflow-y-auto">
            <DialogHeader>
              <DialogTitle>
                {editingActivity ? "Edit Activity" : "Add New Activity"}
              </DialogTitle>
            </DialogHeader>
            <div className="space-y-4">
              <div>
                <Label htmlFor="activity-type">Activity Type *</Label>
                <Select value={newActivity.activity_type} onValueChange={value => setNewActivity({
                ...newActivity,
                activity_type: value as SalesActivity["activity_type"]
              })}>
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="call">📞 Call</SelectItem>
                    <SelectItem value="meeting_online">💻 Online Meeting</SelectItem>
                    <SelectItem value="visit">🏢 Visit</SelectItem>
                    <SelectItem value="go_show">📈 Go Show</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              
              <div>
                <Label htmlFor="customer">Customer</Label>
                <Select value={newActivity.customer_id || "none"} onValueChange={value => {
                setNewActivity({
                  ...newActivity,
                  customer_id: value === "none" ? undefined : value,
                });
                setSelectedContactRef("none");
                if (value !== "none") {
                  loadContacts(value);
                }
              }}>
                  <SelectTrigger>
                    <SelectValue placeholder="Select customer" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="none">No customer selected</SelectItem>
                    {organizations.filter(org => org.id && org.id.trim() !== '').map(org => <SelectItem key={org.id} value={org.id}>{org.name}</SelectItem>)}
                  </SelectContent>
                </Select>
              </div>

              <div>
                <Label htmlFor="contact">Contact Person</Label>
                <Select value={selectedContactRef || "none"} onValueChange={value => setSelectedContactRef(value)} disabled={!newActivity.customer_id}>
                  <SelectTrigger>
                    <SelectValue placeholder="Select contact person" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="none">No contact selected</SelectItem>
                    {contacts.filter(contact => contact.id && contact.id.trim() !== '').map(contact => <SelectItem key={contact.id} value={contact.id}>{contact.full_name}</SelectItem>)}
                  </SelectContent>
                </Select>
              </div>

              <div>
                <Label htmlFor="opportunity">Link to Opportunity *</Label>
                <Select value={newActivity.opportunity_id || "none"} onValueChange={value => setNewActivity({
                ...newActivity,
                opportunity_id: value === "none" ? undefined : value
              })}>
                  <SelectTrigger>
                    <SelectValue placeholder="Select opportunity" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="none">No opportunity selected</SelectItem>
                    {opportunities.filter(opp => opp.id && opp.id.trim() !== '').map(opp => <SelectItem key={opp.id} value={opp.id}>{opp.name}</SelectItem>)}
                  </SelectContent>
                </Select>
              </div>

              <div>
                
                
              </div>
              
              <div>
                <Label htmlFor="scheduled-at">Scheduled Date & Time *</Label>
                <Input id="scheduled-at" type="datetime-local" value={newActivity.scheduled_at} onChange={e => setNewActivity({
                ...newActivity,
                scheduled_at: e.target.value
              })} />
              </div>

              <div>
                <Label htmlFor="status">Status</Label>
                <Select value={newActivity.status || "scheduled"} onValueChange={value => setNewActivity({
                ...newActivity,
                status: value as SalesActivity["status"]
              })}>
                  <SelectTrigger>
                    <SelectValue placeholder="Select status" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="scheduled">⏰ Scheduled</SelectItem>
                    <SelectItem value="done">✅ Done</SelectItem>
                    <SelectItem value="canceled">❌ Canceled</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              
              <div>
                <Label htmlFor="notes">Notes</Label>
                <Textarea id="notes" value={newActivity.notes || ""} onChange={e => setNewActivity({
                ...newActivity,
                notes: e.target.value
              })} placeholder="Add notes about the activity..." rows={3} />
              </div>
              
              <div className="flex justify-end gap-2 pt-4">
                <Button variant="outline" onClick={resetForm}>
                  Cancel
                </Button>
                <Button onClick={handleSaveActivity} className="bg-primary hover:bg-primary/90">
                  {editingActivity ? "Update Activity" : "Save Activity"}
                </Button>
              </div>
            </div>
          </DialogContent>
        </Dialog>
      </div>

      {/* Search and Filters */}
      <Card className="bg-card border-border">
        <CardContent className="p-4">
          <div className="flex flex-col md:flex-row gap-4">
            <div className="relative flex-1">
              <Search className="absolute left-3 top-1/2 transform -translate-y-1/2 text-muted-foreground h-4 w-4" />
              <Input placeholder="Search activities..." value={searchQuery} onChange={e => setSearchQuery(e.target.value)} className="pl-10" />
            </div>
            
            <div className="flex gap-2 flex-wrap">
              <Select value={filterType} onValueChange={setFilterType}>
                <SelectTrigger className="w-[150px]">
                  <SelectValue placeholder="Filter by type" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">All Types</SelectItem>
                  <SelectItem value="call">📞 Call</SelectItem>
                  <SelectItem value="meeting_online">💻 Online Meeting</SelectItem>
                  <SelectItem value="visit">🏢 Visit</SelectItem>
                  <SelectItem value="go_show">📈 Go Show</SelectItem>
                </SelectContent>
              </Select>

              <Select value={filterStatus} onValueChange={setFilterStatus}>
                <SelectTrigger className="w-[120px]">
                  <SelectValue placeholder="Status filter" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">All Status</SelectItem>
                  <SelectItem value="scheduled">⏰ Scheduled</SelectItem>
                  <SelectItem value="done">✅ Done</SelectItem>
                  <SelectItem value="canceled">❌ Canceled</SelectItem>
                </SelectContent>
              </Select>
              
              <Select value={dateFilter} onValueChange={setDateFilter}>
                <SelectTrigger className="w-[120px]">
                  <SelectValue placeholder="Date filter" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">All Time</SelectItem>
                  <SelectItem value="today">Today</SelectItem>
                  <SelectItem value="week">This Week</SelectItem>
                </SelectContent>
              </Select>

              {canSeeUserManagementFilters && (
                <>
                  <Select value={assigneeMode} onValueChange={(v) => setAssigneeMode(v as any)}>
                    <SelectTrigger className="w-[160px]">
                      <SelectValue placeholder="Assignees" />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="my">My Activities</SelectItem>

                      {/* Only HEAD can see/use By Manager */}
                      {canUseByManager && <SelectItem value="manager">By Manager</SelectItem>}

                      {/* Head + Manager can see/use Custom */}
                      {canUseCustomAssignee && <SelectItem value="custom">Custom (checkbox)</SelectItem>}
                    </SelectContent>
                  </Select>

                  {/* Manager picker only exists for HEAD and only when mode is manager */}
                  {canUseByManager && assigneeMode === "manager" && (
                    <Select value={selectedManager} onValueChange={setSelectedManager}>
                      <SelectTrigger className="w-[220px]">
                        <SelectValue placeholder="Select manager" />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="all">All visible team</SelectItem>
                        {visibleUsers
                          .filter(
                            (u) =>
                              (u.role || "").toLowerCase().includes("manager") ||
                              (u.role || "").toLowerCase().includes("head")
                          )
                          .map((u) => (
                            <SelectItem key={u.user_id} value={u.user_id}>
                              {u.full_name || u.user_id}
                            </SelectItem>
                          ))}
                      </SelectContent>
                    </Select>
                  )}
                </>
              )}

              {assigneeMode === "manager" && (
                <Select value={selectedManager} onValueChange={setSelectedManager}>
                  <SelectTrigger className="w-[220px]">
                    <SelectValue placeholder="Select manager" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">All visible team</SelectItem>
                    {visibleUsers
                      .filter(u => (u.role || "").toLowerCase().includes("manager") || (u.role || "").toLowerCase().includes("head"))
                      .map(u => (
                        <SelectItem key={u.user_id} value={u.user_id}>
                          {u.full_name || u.user_id}
                        </SelectItem>
                      ))}
                  </SelectContent>
                </Select>
              )}
            </div>
            {canUseCustomAssignee && assigneeMode === "custom" && (
              <div className="mt-3 border border-border rounded-md p-3">
                <div className="text-sm font-medium mb-2">Select reps</div>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-2 max-h-44 overflow-auto pr-2">
                  {visibleUsers.map(u => {
                    const checked = selectedUserIds.has(u.user_id);
                    return (
                      <label key={u.user_id} className="flex items-center gap-2 text-sm cursor-pointer">
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={(e) => {
                            setSelectedUserIds(prev => {
                              const next = new Set(prev);
                              if (e.target.checked) next.add(u.user_id);
                              else next.delete(u.user_id);
                              return next;
                            });
                          }}
                        />
                        <span>{u.full_name || u.user_id}</span>
                      </label>
                    );
                  })}
                </div>

                <div className="flex gap-2 mt-3">
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => setSelectedUserIds(new Set(visibleUsers.map(u => u.user_id)))}
                  >
                    Select all
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => setSelectedUserIds(new Set())}
                  >
                    Clear
                  </Button>
                </div>
              </div>
            )}
          </div>
        </CardContent>
      </Card>

      {/* Activities List */}
      <Card className="bg-card border-border">
        <CardHeader>
          <CardTitle className="text-lg">Activities ({filteredActivities.length})</CardTitle>
        </CardHeader>
        <CardContent>
          <div className="space-y-4">
            {filteredActivities.length === 0 ? <div className="text-center py-8 text-muted-foreground">
                No activities found. {searchQuery || filterType !== "all" || filterStatus !== "all" || dateFilter !== "all" ? "Try adjusting your filters." : "Add your first activity!"}
              </div> : filteredActivities.map(activity => {
            const ActivityIcon = getActivityIcon(activity.activity_type);
            const StatusIcon = getStatusIcon(activity.status);
            return <div key={activity.id} className="p-4 border border-border rounded-lg hover:bg-muted/50 transition-colors">
                    <div className="flex items-start justify-between">
                      <div className="space-y-2 flex-1">
                        <div className="flex items-center gap-3">
                          <div className="flex items-center gap-2">
                            <ActivityIcon className="h-4 w-4" />
                            <Badge className={`${getActivityBadgeColor(activity.activity_type)} border`}>
                              {getActivityTypeLabel(activity.activity_type)}
                            </Badge>
                            <Badge className={`${getStatusBadgeColor(activity.status)} border`}>
                              <StatusIcon className="h-3 w-3 mr-1" />
                              {activity.status}
                            </Badge>
                          </div>
                        </div>
                        
                        <div className="space-y-1">
                          <h4 className="font-medium text-foreground">{activity.customer_name}</h4>
                          {/* {activity.pic_name && <p className="text-sm text-muted-foreground">Contact: {activity.pic_name}</p>} */}
                          {activity.opportunity_name && <p className="text-sm text-muted-foreground">Opportunity: {activity.opportunity_name}</p>}
                          {activity.new_opportunity_name && <p className="text-sm text-muted-foreground">New Opportunity: {activity.new_opportunity_name}</p>}
                        </div>
                        
                        <div className="flex items-center gap-4 text-sm text-muted-foreground">
                          <span>
                            {(() => {
                              const { due_at, scheduled_at, created_at } = activity;

                              if (due_at) {
                                return `Due at ${format(new Date(due_at), "MMM d, yyyy 'at' HH:mm")}`;
                              }

                              if (scheduled_at) {
                                return `Scheduled for ${format(new Date(scheduled_at), "MMM d, yyyy 'at' HH:mm")}`;
                              }

                              return `Created at ${format(new Date(created_at), "MMM d, yyyy 'at' HH:mm")}`;
                            })()}
                          </span>
                        </div>
                        
                        {(activity.description?.trim() || activity.notes) && (
                          <p className="text-sm text-muted-foreground bg-muted/50 rounded p-2">
                            {activity.description?.trim() || activity.notes}
                          </p>
                        )}

                        {/* MOM Section for Visits */}
                        {activity.activity_type === "visit" && <div className="mt-3 space-y-2">
                            <div className="flex items-center justify-between">
                              <Label className="text-sm font-medium">Minutes of Meeting</Label>
                              {activity.status === "done" && !editingMom && <Button variant="outline" size="sm" onClick={() => handleEditMom(activity)}>
                                  <Edit className="h-3 w-3 mr-1" />
                                  Edit MOM
                                </Button>}
                            </div>
                            
                            {editingMom && editingMom.id === activity.id ? <div className="space-y-2">
                                <Textarea value={editingMom.mom_text} onChange={e => setEditingMom({
                        ...editingMom,
                        mom_text: e.target.value
                      })} placeholder="Enter minutes of meeting..." rows={3} />
                                <div className="flex gap-2">
                                  <Button size="sm" onClick={handleSaveMom}>
                                    <Check className="h-3 w-3 mr-1" />
                                    Save
                                  </Button>
                                  <Button variant="outline" size="sm" onClick={handleCancelEditMom}>
                                    <X className="h-3 w-3 mr-1" />
                                    Cancel
                                  </Button>
                                </div>
                              </div> : <div className="text-sm bg-muted/50 rounded p-2">
                                {activity.mom_text || "No minutes of meeting recorded yet."}
                                {activity.mom_added_at && <div className="text-xs text-muted-foreground mt-1">
                                    Updated: {format(new Date(activity.mom_added_at), "MMM d, yyyy 'at' HH:mm")}
                                  </div>}
                              </div>}
                          </div>}
                      </div>
                      
                      <div className="flex items-center gap-2 ml-4">
                        {activity.status === "scheduled" && <>
                            <Button variant="outline" size="sm" onClick={() => handleUpdateStatus(activity.id, "done")}>
                              <CheckCircle className="h-3 w-3 mr-1" />
                              Done
                            </Button>
                            <Button variant="outline" size="sm" onClick={() => handleUpdateStatus(activity.id, "canceled")}>
                              <XCircle className="h-3 w-3 mr-1" />
                              Cancel
                            </Button>
                          </>}
                        <Button variant="outline" size="sm" onClick={() => handleEditActivity(activity)}>
                          <Edit className="h-3 w-3" />
                        </Button>
                        <Button variant="outline" size="sm" onClick={() => handleDeleteActivity(activity.id)}>
                          <Trash2 className="h-3 w-3" />
                        </Button>
                      </div>
                    </div>
                  </div>;
          })}
          </div>
        </CardContent>
      </Card>
    </div>;
}