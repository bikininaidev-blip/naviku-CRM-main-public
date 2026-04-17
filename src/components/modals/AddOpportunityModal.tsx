// src/components/AddOpportunityModal.tsx
import React, { useEffect, useMemo, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Calendar as CalendarIcon } from "lucide-react";
import { Calendar } from "@/components/ui/calendar";
import { cn } from "@/lib/utils";
import { format } from "date-fns";
import { supabase } from "@/integrations/supabase/client";
import { toast } from "sonner";

import { useProfile, getVisibleUserIds, useVisibilityStore } from "@/hooks/useProfile";

type OpportunityStatus = "Hot" | "Warm" | "Cold";
type OpportunityProgress = "Prospecting" | "Qualification" | "Approaching" | "Presentation/POC";

interface NewOpportunity {
  name: string;
  description: string;
  product: string;
  amount: string;
  currency: string;
  status: OpportunityStatus;
  customerId: string;
  endUserId?: string;
  expectedCloseDate: string; // yyyy-mm-dd
  progress: OpportunityProgress;
}

interface OrganizationRow {
  id: string;
  name: string;
  type: string | null;
  created_by: string | null;
  is_active: boolean | null;
}

interface Pipeline {
  id: string;
  name: string;
  stages: PipelineStage[];
}

interface PipelineStage {
  id: string;
  name: string;
  sort_order: number;
  default_probability: number;
}

interface AddOpportunityModalProps {
  isOpen: boolean;
  onClose: () => void;
  onAddOpportunity: () => void;
}

const DEFAULT_OPP: NewOpportunity = {
  name: "",
  description: "",
  product: "",
  amount: "",
  currency: "IDR",
  status: "Warm",
  customerId: "",
  endUserId: "",
  expectedCloseDate: "",
  progress: "Prospecting",
};

function formatMoneyInput(raw: string) {
  const digits = raw.replace(/[^\d]/g, "");
  return digits.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
}

function parseMoney(formatted: string) {
  const n = parseFloat((formatted || "").replace(/,/g, ""));
  return Number.isFinite(n) ? n : 0;
}

function isoDateTodayPlus(days: number) {
  const d = new Date();
  d.setDate(d.getDate() + days);
  return d.toISOString().split("T")[0];
}

function chunk<T>(arr: T[], size: number) {
  const out: T[][] = [];
  for (let i = 0; i < arr.length; i += size) out.push(arr.slice(i, i + size));
  return out;
}

export default function AddOpportunityModal({ isOpen, onClose, onAddOpportunity }: AddOpportunityModalProps) {
  const { profile, loading: profileLoading } = useProfile();

  const [loading, setLoading] = useState(false);
  const [customers, setCustomers] = useState<OrganizationRow[]>([]);
  const [endUsers, setEndUsers] = useState<OrganizationRow[]>([]);
  const [pipeline, setPipeline] = useState<Pipeline | null>(null);
  const [newOpportunity, setNewOpportunity] = useState<NewOpportunity>(DEFAULT_OPP);

  const visibilityStore = useVisibilityStore();
  const visibleUserIds = visibilityStore.visibleUserIds;
  const visibleLoaded = visibilityStore.loaded;

  const resetForm = () => setNewOpportunity(DEFAULT_OPP);

  const handleCancel = () => {
    resetForm();
    onClose();
  };

  // --- Core: fetch orgs by created_by IN visibleUserIds, chunked safely ---
  async function fetchOrganizationsByVisibility(params: {
    type: "customer" | "end_user";
    visibleIds: string[];
  }) {
    const { type, visibleIds } = params;

    // If none visible, return none
    if (!visibleIds.length) return [] as OrganizationRow[];

    // PostgREST `in()` has practical URL-length limits; chunk to be safe
    // 100 is usually fine. If your IDs list can be huge, reduce to 50.
    const chunks = chunk(visibleIds, 100);

    const results: OrganizationRow[] = [];
    for (const ids of chunks) {
      const { data, error } = await supabase
        .from("organizations")
        .select("id, name, type, created_by, is_active")
        .eq("type", type)
        .eq("is_active", true)
        .in("created_by", ids)
        .order("name");

      if (error) throw error;
      if (data?.length) results.push(...(data as any));
    }

    // de-dupe (in case of overlaps, just in case)
    const map = new Map<string, OrganizationRow>();
    for (const r of results) map.set(r.id, r);
    return Array.from(map.values());
  }

  // Fetch customers/endUsers + pipeline when modal opens
  useEffect(() => {
    if (!isOpen) return;

    const run = async () => {
      try {
        // 1) Ensure profile loaded
        if (profileLoading) return;
        if (!profile) {
          toast.error("User profile not found");
          setCustomers([]);
          setEndUsers([]);
          setPipeline(null);
          return;
        }

        // 2) Ensure visibility computed & cached
        let ids = visibleUserIds;
        if (!visibleLoaded) {
          ids = await getVisibleUserIds(profile);
        }

        // 3) Fetch orgs based on visibility + created_by
        const [customerData, endUserData] = await Promise.all([
          fetchOrganizationsByVisibility({ type: "customer", visibleIds: ids }),
          fetchOrganizationsByVisibility({ type: "end_user", visibleIds: ids }),
        ]);

        setCustomers(customerData);
        setEndUsers(endUserData);

        // 4) Fetch default pipeline + stages (unchanged)
        const { data: pipelineData, error: pipelineError } = await supabase
          .from("pipelines")
          .select("id, name")
          .eq("is_active", true)
          .order("created_at")
          .limit(1)
          .maybeSingle();

        if (pipelineError) {
          console.error("Pipeline fetch error:", pipelineError);
          toast.error("Failed to load pipeline configuration");
          setPipeline(null);
          return;
        }

        if (!pipelineData) {
          toast.error("No active pipeline found. Please contact your administrator.");
          setPipeline(null);
          return;
        }

        const { data: stagesData, error: stagesError } = await supabase
          .from("pipeline_stages")
          .select("id, name, sort_order, default_probability")
          .eq("pipeline_id", pipelineData.id)
          .eq("is_active", true)
          .order("sort_order");

        if (stagesError) {
          console.error("Stages fetch error:", stagesError);
          toast.error("Failed to load pipeline stages");
          setPipeline(null);
          return;
        }

        setPipeline({
          id: pipelineData.id,
          name: pipelineData.name,
          stages: (stagesData ?? []) as any,
        });

        setNewOpportunity((prev) => ({ ...prev, progress: "Prospecting" }));
      } catch (e) {
        console.error("Error fetching data:", e);
        toast.error("Failed to load form data");
      }
    };

    void run();
  }, [isOpen, profileLoading, profile, visibleLoaded, visibleUserIds]);

  const handleSubmit = async () => {
    if (!newOpportunity.name.trim()) return toast.error("Opportunity name is required");
    if (!newOpportunity.customerId) return toast.error("Please select a customer");
    if (!newOpportunity.product) return toast.error("Please select a product");
    if (!pipeline?.id || !pipeline.stages?.length) return toast.error("Pipeline configuration not loaded");

    setLoading(true);
    try {
      const { data: auth, error: authErr } = await supabase.auth.getUser();
      if (authErr) throw authErr;

      const userId = auth.user?.id;
      if (!userId) {
        toast.error("User not authenticated");
        return;
      }

      const amount = parseMoney(newOpportunity.amount);
      const expectedCloseDate = newOpportunity.expectedCloseDate || isoDateTodayPlus(30);

      const endUserId = newOpportunity.endUserId?.trim()
        ? newOpportunity.endUserId
        : newOpportunity.customerId;

      const { error: oppError } = await supabase.from("opportunities").insert({
        name: newOpportunity.name.trim(),
        description: newOpportunity.description?.trim() ? newOpportunity.description.trim() : null,
        product: newOpportunity.product || null,
        amount: amount || null,
        currency: newOpportunity.currency,
        probability: 10,
        expected_close_date: expectedCloseDate,
        customer_id: newOpportunity.customerId,
        end_user_id: endUserId,
        end_user_mode: newOpportunity.endUserId?.trim() ? null : "same_as_customer",
        pipeline_id: pipeline.id,
        stage_id: pipeline.stages[0]?.id,
        status: "open",
        created_by: userId,
        owner_id: userId,
      });

      if (oppError) throw oppError;

      toast.success("Opportunity created successfully!");
      onAddOpportunity();
      handleCancel();
    } catch (e) {
      console.error("Error creating opportunity:", e);
      toast.error("Failed to create opportunity");
    } finally {
      setLoading(false);
    }
  };

  const isDisabled = useMemo(() => loading || profileLoading, [loading, profileLoading]);

  const submitDisabled = useMemo(() => {
    return (
      isDisabled ||
      !newOpportunity.name.trim() ||
      !newOpportunity.customerId ||
      !newOpportunity.product ||
      !pipeline?.id ||
      !(pipeline.stages?.length > 0)
    );
  }, [isDisabled, newOpportunity, pipeline]);

  return (
    <Dialog open={isOpen} onOpenChange={onClose}>
      <DialogContent className="sm:max-w-lg animate-in zoom-in-95 duration-200 max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="text-xl">Add New Opportunity</DialogTitle>
        </DialogHeader>

        <div className="space-y-4 pt-4">
          {/* Opportunity Name */}
          <div className="space-y-2">
            <Label htmlFor="name" className="text-sm font-medium">
              Opportunity Name <span className="text-destructive">*</span>
            </Label>
            <Input
              id="name"
              value={newOpportunity.name}
              onChange={(e) => setNewOpportunity((prev) => ({ ...prev, name: e.target.value }))}
              placeholder="Enter opportunity name"
              className="w-full"
              disabled={isDisabled}
            />
          </div>

          {/* Customer */}
          <div className="space-y-2">
            <Label className="text-sm font-medium">
              Customer <span className="text-destructive">*</span>
            </Label>
            <Select
              value={newOpportunity.customerId}
              onValueChange={(value) => setNewOpportunity((prev) => ({ ...prev, customerId: value }))}
              disabled={isDisabled}
            >
              <SelectTrigger className="w-full">
                <SelectValue placeholder={profileLoading ? "Loading..." : "Select customer"} />
              </SelectTrigger>
              <SelectContent>
                {customers
                  .filter((c) => c.id && c.name)
                  .map((customer) => (
                    <SelectItem key={customer.id} value={customer.id}>
                      {customer.name}
                    </SelectItem>
                  ))}
                {customers.length === 0 && (
                  <div className="px-3 py-2 text-xs text-muted-foreground">
                    No customers found (based on your visibility)
                  </div>
                )}
              </SelectContent>
            </Select>
          </div>

          {/* End User */}
          <div className="space-y-2">
            <Label className="text-sm font-medium">
              End User <span className="text-destructive">*</span>
            </Label>
            <Select
              value={newOpportunity.endUserId?.trim() ? newOpportunity.endUserId : "none"}
              onValueChange={(value) =>
                setNewOpportunity((prev) => ({
                  ...prev,
                  endUserId: value === "none" ? "" : value,
                }))
              }
              disabled={isDisabled}
            >
              <SelectTrigger className="w-full">
                <SelectValue placeholder="Select end user" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="none">Same as customer</SelectItem>
                {endUsers
                  .filter((u) => u.id && u.name)
                  .map((u) => (
                    <SelectItem key={u.id} value={u.id}>
                      {u.name}
                    </SelectItem>
                  ))}
                {endUsers.length === 0 && (
                  <div className="px-3 py-2 text-xs text-muted-foreground">
                    No end users found (based on your visibility)
                  </div>
                )}
              </SelectContent>
            </Select>
          </div>

          {/* Product */}
          <div className="space-y-2">
            <Label className="text-sm font-medium">
              Product <span className="text-destructive">*</span>
            </Label>
            <Select
              value={newOpportunity.product}
              onValueChange={(value) => setNewOpportunity((prev) => ({ ...prev, product: value }))}
              disabled={isDisabled}
            >
              <SelectTrigger className="w-full">
                <SelectValue placeholder="Select product" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="Infrastructure">Infrastructure</SelectItem>
                <SelectItem value="Security">Security</SelectItem>
                <SelectItem value="Automation">Automation</SelectItem>
                <SelectItem value="Prosnap">Prosnap</SelectItem>
                <SelectItem value="Services">Services</SelectItem>
                <SelectItem value="Manage Services">Manage Services</SelectItem>
                <SelectItem value="Other">Other</SelectItem>
              </SelectContent>
            </Select>
          </div>

          {/* Amount */}
          <div className="space-y-2">
            <Label htmlFor="amount" className="text-sm font-medium">
              Amount
            </Label>
            <Input
              id="amount"
              type="text"
              value={newOpportunity.amount}
              onChange={(e) => setNewOpportunity((prev) => ({ ...prev, amount: formatMoneyInput(e.target.value) }))}
              placeholder="0,000"
              className="text-right"
              disabled={isDisabled}
              inputMode="numeric"
              autoComplete="off"
            />
          </div>

          {/* Currency */}
          <div className="space-y-2">
            <Label className="text-sm font-medium">Currency</Label>
            <Select
              value={newOpportunity.currency}
              onValueChange={(value) => setNewOpportunity((prev) => ({ ...prev, currency: value }))}
              disabled={isDisabled}
            >
              <SelectTrigger className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="IDR">IDR</SelectItem>
                <SelectItem value="USD">USD</SelectItem>
              </SelectContent>
            </Select>
          </div>

          {/* Target Close */}
          <div className="space-y-2">
            <Label className="text-sm font-medium">Target Close</Label>
            <Popover>
              <PopoverTrigger asChild>
                <Button
                  variant="outline"
                  disabled={isDisabled}
                  className={cn("w-full justify-start text-left font-normal", !newOpportunity.expectedCloseDate && "text-muted-foreground")}
                >
                  <CalendarIcon className="mr-2 h-4 w-4" />
                  {newOpportunity.expectedCloseDate
                    ? format(new Date(newOpportunity.expectedCloseDate), "PPP")
                    : "Pick target close date"}
                </Button>
              </PopoverTrigger>
              <PopoverContent className="w-auto p-0" align="start">
                <Calendar
                  mode="single"
                  selected={newOpportunity.expectedCloseDate ? new Date(newOpportunity.expectedCloseDate) : undefined}
                  onSelect={(date) =>
                    setNewOpportunity((prev) => ({
                      ...prev,
                      expectedCloseDate: date ? format(date, "yyyy-MM-dd") : "",
                    }))
                  }
                  initialFocus
                  className="pointer-events-auto"
                />
              </PopoverContent>
            </Popover>
          </div>

          {/* Opportunity Progress - Fixed */}
          <div className="space-y-2">
            <Label className="text-sm font-medium">Opportunity Stage</Label>
            <div className="flex items-center justify-between p-3 bg-muted rounded-md">
              <span className="text-sm font-medium">Prospecting</span>
              <span className="text-xs text-muted-foreground">All opportunities start here</span>
            </div>
            <p className="text-xs text-muted-foreground">
              New opportunities must start at Prospecting stage. Use "Next Step" to advance through stages sequentially.
            </p>
          </div>

          {/* Description */}
          <div className="space-y-2">
            <Label htmlFor="description" className="text-sm font-medium">
              Description (Optional)
            </Label>
            <Textarea
              id="description"
              value={newOpportunity.description}
              onChange={(e) => setNewOpportunity((prev) => ({ ...prev, description: e.target.value }))}
              placeholder="Add any additional notes about this opportunity..."
              className="w-full resize-none"
              rows={3}
              disabled={isDisabled}
            />
          </div>
        </div>

        {/* Action Buttons */}
        <div className="flex flex-col-reverse sm:flex-row sm:justify-end sm:space-x-3 pt-6 gap-3">
          <Button variant="outline" onClick={handleCancel} className="sm:w-auto" disabled={loading}>
            Cancel
          </Button>
          <Button onClick={handleSubmit} disabled={submitDisabled} className="sm:w-auto">
            {loading ? "Creating..." : "Create Opportunity"}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
