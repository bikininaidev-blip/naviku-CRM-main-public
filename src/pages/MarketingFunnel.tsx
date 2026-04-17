// MarketingFunnel.tsx
import React, { useCallback, useEffect, useMemo, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/hooks/useAuth";
import { useProfile } from "@/hooks/useProfile";

import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Skeleton } from "@/components/ui/skeleton";
import { Separator } from "@/components/ui/separator";

type Channel = {
  id: string;
  client_id: string;
  name: string;
  type: string;
  is_active: boolean;
  metadata: any | null;
};

type Campaign = {
  id: string;
  name: string;
  channel_id: string;
};

type Lead = {
  id: string;
  client_id: string;
  full_name: string | null;
  email: string | null;
  phone: string | null;
  company_name: string | null;
  title: string | null;
  channel_id: string;
  campaign_id: string | null;
  source: string | null;
  stage: string;
  stage_updated_at: string;
  owner_id: string | null;
  organization_id: string | null;
  opportunity_id: string | null;
  notes: string | null;
  created_at: string;
};

type Integration = {
  id: string;
  client_id: string;
  provider: "meta_ads" | "google_ads" | string;
  status: "disconnected" | "connected" | "error" | string;
  external_account_id: string | null;
  display_name: string | null;
  last_sync_at: string | null;
  last_sync_status: string | null;
  last_sync_error: string | null;
  channel_id: string | null;
};

const STAGES = [
  { value: "lead", label: "Lead" },
  { value: "mql", label: "MQL" },
  { value: "sql", label: "SQL" },
  { value: "demo", label: "Demo" },
  { value: "opportunity", label: "Opportunity" },
  { value: "closed_won", label: "Closed Won" },
  { value: "closed_lost", label: "Closed Lost" },
];

function stageBadge(stage: string) {
  const map: Record<string, { variant?: any; text: string }> = {
    lead: { variant: "secondary", text: "Lead" },
    mql: { variant: "outline", text: "MQL" },
    sql: { variant: "default", text: "SQL" },
    demo: { variant: "default", text: "Demo" },
    opportunity: { variant: "default", text: "Opportunity" },
    closed_won: { variant: "default", text: "Won" },
    closed_lost: { variant: "destructive", text: "Lost" },
  };
  return map[stage] ?? { variant: "secondary", text: stage };
}

export default function MarketingFunnel() {
  const { user } = useAuth();
  const { profile, loading: profileLoading } = useProfile();

  const clientId = profile?.client_id ?? null;

  const [activeTab, setActiveTab] = useState<"overview" | "leads" | "channels" | "integrations">("overview");

  const [loading, setLoading] = useState(true);
  const [channels, setChannels] = useState<Channel[]>([]);
  const [campaigns, setCampaigns] = useState<Campaign[]>([]);
  const [leads, setLeads] = useState<Lead[]>([]);
  const [integrations, setIntegrations] = useState<Integration[]>([]);

  // Filters
  const [stageFilter, setStageFilter] = useState<string>("all");
  const [q, setQ] = useState("");

  // Channel modal
  const [channelModalOpen, setChannelModalOpen] = useState(false);
  const [channelName, setChannelName] = useState("");
  const [channelType, setChannelType] = useState<"manual" | "other">("manual");

  // Lead modal
  const [leadModalOpen, setLeadModalOpen] = useState(false);
  const [leadDraft, setLeadDraft] = useState<Partial<Lead>>({
    full_name: "",
    email: "",
    phone: "",
    company_name: "",
    title: "",
    source: "manual",
    stage: "lead",
    notes: "",
  });

  const [convertLoading, setConvertLoading] = useState<string | null>(null);
  const [savingLead, setSavingLead] = useState(false);
  const [savingChannel, setSavingChannel] = useState(false);

  const safeReady = !!user && !!clientId && !profileLoading;

  const loadAll = useCallback(async () => {
    if (!safeReady) return;

    setLoading(true);
    try {
      const [chRes, campRes, leadRes, intRes] = await Promise.all([
        supabase.from("marketing_channels").select("*").eq("client_id", clientId).order("created_at", { ascending: false }),
        supabase.from("marketing_campaigns").select("id,name,channel_id").eq("client_id", clientId).order("created_at", { ascending: false }),
        supabase
          .from("marketing_leads")
          .select("*")
          .eq("client_id", clientId)
          .order("created_at", { ascending: false })
          .limit(300),
        supabase.from("marketing_integrations").select("*").eq("client_id", clientId),
      ]);

      if (chRes.error) throw chRes.error;
      if (campRes.error) throw campRes.error;
      if (leadRes.error) throw leadRes.error;
      if (intRes.error) throw intRes.error;

      setChannels(chRes.data ?? []);
      setCampaigns(campRes.data ?? []);
      setLeads(leadRes.data ?? []);
      setIntegrations(intRes.data ?? []);
    } finally {
      setLoading(false);
    }
  }, [safeReady, clientId]);

  useEffect(() => {
    loadAll();
  }, [loadAll]);

  const funnelCounts = useMemo(() => {
    const base: Record<string, number> = {};
    for (const s of STAGES) base[s.value] = 0;
    for (const l of leads) base[l.stage] = (base[l.stage] ?? 0) + 1;
    return base;
  }, [leads]);

  const filteredLeads = useMemo(() => {
    const qlc = q.trim().toLowerCase();
    return leads.filter((l) => {
      if (stageFilter !== "all" && l.stage !== stageFilter) return false;
      if (!qlc) return true;
      const blob = [
        l.full_name,
        l.email,
        l.phone,
        l.company_name,
        l.title,
        l.source,
        l.notes,
      ]
        .filter(Boolean)
        .join(" ")
        .toLowerCase();
      return blob.includes(qlc);
    });
  }, [leads, stageFilter, q]);

  const channelNameById = useMemo(() => {
    const map = new Map<string, Channel>();
    channels.forEach((c) => map.set(c.id, c));
    return map;
  }, [channels]);

  const campaignNameById = useMemo(() => {
    const map = new Map<string, Campaign>();
    campaigns.forEach((c) => map.set(c.id, c));
    return map;
  }, [campaigns]);

  async function createChannel() {
    if (!clientId || !user?.id) return;
    const name = channelName.trim();
    if (!name) return;

    setSavingChannel(true);
    try {
      const { error } = await supabase.from("marketing_channels").insert({
        client_id: clientId,
        name,
        type: channelType,
        is_active: true,
        created_by: user.id,
      });

      if (error) throw error;

      setChannelModalOpen(false);
      setChannelName("");
      setChannelType("manual");
      await loadAll();
    } finally {
      setSavingChannel(false);
    }
  }

  async function toggleChannelActive(ch: Channel) {
    const { error } = await supabase
      .from("marketing_channels")
      .update({ is_active: !ch.is_active })
      .eq("id", ch.id);

    if (error) throw error;
    await loadAll();
  }

  async function createLead() {
    if (!clientId || !user?.id) return;

    if (!leadDraft.channel_id) {
      // default to first manual channel if user didn't pick
      const first = channels.find((c) => c.is_active) ?? channels[0];
      if (!first) return;
      leadDraft.channel_id = first.id;
    }

    setSavingLead(true);
    try {
      const { error } = await supabase.from("marketing_leads").insert({
        client_id: clientId,
        full_name: leadDraft.full_name || null,
        email: leadDraft.email || null,
        phone: leadDraft.phone || null,
        company_name: leadDraft.company_name || null,
        title: leadDraft.title || null,
        channel_id: leadDraft.channel_id,
        campaign_id: leadDraft.campaign_id || null,
        source: leadDraft.source || "manual",
        stage: leadDraft.stage || "lead",
        stage_updated_at: new Date().toISOString(),
        notes: leadDraft.notes || null,
        created_by: user.id,
        owner_id: user.id, // default owner = creator; adjust if you have team assignment UI
      });

      if (error) throw error;

      setLeadModalOpen(false);
      setLeadDraft({
        full_name: "",
        email: "",
        phone: "",
        company_name: "",
        title: "",
        source: "manual",
        stage: "lead",
        notes: "",
      });
      await loadAll();
    } finally {
      setSavingLead(false);
    }
  }

  async function updateLeadStage(leadId: string, nextStage: string) {
    const { error } = await supabase
      .from("marketing_leads")
      .update({ stage: nextStage, stage_updated_at: new Date().toISOString() })
      .eq("id", leadId);

    if (error) throw error;

    // optional: also create event
    await supabase.from("marketing_lead_events").insert({
      client_id: clientId!,
      lead_id: leadId,
      event_type: "stage_change",
      payload: { to: nextStage },
      created_by: user?.id ?? null,
    });

    await loadAll();
  }

  // HYBRID: Convert lead => organization + opportunity
  async function convertToOpportunity(lead: Lead) {
    if (!clientId || !user?.id) return;
    if (lead.opportunity_id) return;

    setConvertLoading(lead.id);
    try {
      // 1) Ensure organization exists
      let organizationId = lead.organization_id;

      if (!organizationId) {
        const orgName =
          lead.company_name?.trim() ||
          lead.full_name?.trim() ||
          lead.email?.trim() ||
          lead.phone?.trim() ||
          "New Organization";

        const { data: orgIns, error: orgErr } = await supabase
          .from("organizations")
          .insert({
            name: orgName,
            org_type: "customer",
            created_by: user.id,
            client_id: clientId,
            email: lead.email ?? null,
            phone: lead.phone ?? null,
            notes: `Created from marketing lead: ${lead.id}`,
          })
          .select("id")
          .single();

        if (orgErr) throw orgErr;
        organizationId = orgIns.id;
      }

      // 2) Create opportunity
      const channelName = channelNameById.get(lead.channel_id)?.name ?? "Unknown Channel";
      const oppName = `${lead.company_name || lead.full_name || "Lead"} - ${channelName}`;

      const { data: oppIns, error: oppErr } = await supabase
        .from("opportunities")
        .insert({
          name: oppName,
          description: lead.notes ?? `Converted from lead ${lead.id}`,
          owner_id: user.id,
          customer_id: organizationId,
          created_by: user.id,
          stage: "Prospecting", // your default enum is Prospecting
          created_at: new Date().toISOString(),
          updated_at: new Date().toISOString(),
        })
        .select("id")
        .single();

      if (oppErr) throw oppErr;

      // 3) Link lead to opportunity + organization, and bump stage to opportunity
      const { error: leadUpdErr } = await supabase
        .from("marketing_leads")
        .update({
          organization_id: organizationId,
          opportunity_id: oppIns.id,
          stage: "opportunity",
          stage_updated_at: new Date().toISOString(),
        })
        .eq("id", lead.id);

      if (leadUpdErr) throw leadUpdErr;

      await supabase.from("marketing_lead_events").insert({
        client_id: clientId,
        lead_id: lead.id,
        event_type: "system",
        payload: { action: "converted_to_opportunity", opportunity_id: oppIns.id, organization_id: organizationId },
        created_by: user.id,
      });

      await loadAll();
    } finally {
      setConvertLoading(null);
    }
  }

  async function upsertIntegration(provider: "meta_ads" | "google_ads") {
    if (!clientId || !user?.id) return;

    // Ensure a channel exists for provider so reporting is consistent
    let providerChannel = channels.find((c) => c.type === provider);
    if (!providerChannel) {
      const { data: chIns, error: chErr } = await supabase
        .from("marketing_channels")
        .insert({
          client_id: clientId,
          name: provider === "meta_ads" ? "Meta Ads" : "Google Ads",
          type: provider,
          is_active: true,
          created_by: user.id,
        })
        .select("*")
        .single();

      if (chErr) throw chErr;
      providerChannel = chIns;
    }

    const { error } = await supabase.from("marketing_integrations").upsert(
      {
        client_id: clientId,
        provider,
        status: "connected",
        channel_id: providerChannel.id,
        display_name: provider === "meta_ads" ? "Meta Ads Integration" : "Google Ads Integration",
        created_by: user.id,
      },
      { onConflict: "client_id,provider" }
    );

    if (error) throw error;

    await loadAll();
  }

  async function triggerSync(integration: Integration) {
    if (!clientId || !user?.id) return;

    const { error } = await supabase.from("marketing_sync_jobs").insert({
      client_id: clientId,
      integration_id: integration.id,
      job_type: "sync",
      status: "queued",
      created_by: user.id,
      created_at: new Date().toISOString(),
    });

    if (error) throw error;

    // NOTE: In real integration you would call an Edge Function now (see guidelines section).
    await loadAll();
  }

  if (profileLoading || (!safeReady && !profileLoading)) {
    return (
      <div className="p-6 space-y-4">
        <Skeleton className="h-10 w-64" />
        <Skeleton className="h-32 w-full" />
        <Skeleton className="h-80 w-full" />
      </div>
    );
  }

  return (
    <div className="p-6 space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold">Marketing Funnel</h1>
          <p className="text-sm text-muted-foreground">
            Hybrid funnel tracking (Lead → MQL → SQL → Demo → Opportunity) connected to your Pipeline.
          </p>
        </div>

        <div className="flex gap-2">
          <Button variant="outline" onClick={() => setChannelModalOpen(true)}>
            + Channel
          </Button>
          <Button onClick={() => setLeadModalOpen(true)}>+ Lead</Button>
        </div>
      </div>

      <Tabs value={activeTab} onValueChange={(v) => setActiveTab(v as any)}>
        <TabsList>
          <TabsTrigger value="overview">Overview</TabsTrigger>
          <TabsTrigger value="leads">Leads</TabsTrigger>
          <TabsTrigger value="channels">Channels</TabsTrigger>
          <TabsTrigger value="integrations">Integrations</TabsTrigger>
        </TabsList>

        {/* ===================== OVERVIEW ===================== */}
        <TabsContent value="overview" className="space-y-4">
          {loading ? (
            <Skeleton className="h-48 w-full" />
          ) : (
            <div className="grid grid-cols-2 md:grid-cols-4 lg:grid-cols-7 gap-3">
              {STAGES.map((s) => (
                <Card key={s.value}>
                  <CardHeader className="py-3">
                    <CardTitle className="text-sm font-medium">{s.label}</CardTitle>
                  </CardHeader>
                  <CardContent className="pb-4">
                    <div className="text-2xl font-semibold">{funnelCounts[s.value] ?? 0}</div>
                    <div className="text-xs text-muted-foreground">records</div>
                  </CardContent>
                </Card>
              ))}
            </div>
          )}

          <Card>
            <CardHeader>
              <CardTitle className="text-base">What “Hybrid” means here</CardTitle>
            </CardHeader>
            <CardContent className="text-sm text-muted-foreground space-y-2">
              <div>• Marketing generates leads (manual + ads).</div>
              <div>• Sales qualifies (MQL/SQL), books demos, then converts to Pipeline (Opportunity).</div>
              <div>• Once converted, the lead is linked to your <code>opportunities</code> table.</div>
            </CardContent>
          </Card>
        </TabsContent>

        {/* ===================== LEADS ===================== */}
        <TabsContent value="leads" className="space-y-4">
          <Card>
            <CardContent className="pt-6">
              <div className="flex flex-col md:flex-row gap-3 md:items-center md:justify-between">
                <div className="flex gap-2 items-center">
                  <Input placeholder="Search leads (name, email, company...)" value={q} onChange={(e) => setQ(e.target.value)} />
                  <Select value={stageFilter} onValueChange={setStageFilter}>
                    <SelectTrigger className="w-44">
                      <SelectValue placeholder="Stage" />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="all">All stages</SelectItem>
                      {STAGES.map((s) => (
                        <SelectItem key={s.value} value={s.value}>
                          {s.label}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>

                <Button variant="outline" onClick={loadAll}>
                  Refresh
                </Button>
              </div>

              <Separator className="my-4" />

              {loading ? (
                <div className="space-y-2">
                  <Skeleton className="h-12 w-full" />
                  <Skeleton className="h-12 w-full" />
                  <Skeleton className="h-12 w-full" />
                </div>
              ) : filteredLeads.length === 0 ? (
                <div className="text-sm text-muted-foreground">No leads found.</div>
              ) : (
                <div className="space-y-3">
                  {filteredLeads.map((l) => {
                    const st = stageBadge(l.stage);
                    const ch = channelNameById.get(l.channel_id)?.name ?? "Unknown";
                    const camp = l.campaign_id ? campaignNameById.get(l.campaign_id)?.name : null;

                    return (
                      <div key={l.id} className="rounded-lg border p-4 space-y-2">
                        <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-2">
                          <div className="space-y-1">
                            <div className="flex items-center gap-2 flex-wrap">
                              <div className="font-medium">
                                {l.full_name || l.company_name || l.email || l.phone || "Unnamed lead"}
                              </div>
                              <Badge variant={st.variant}>{st.text}</Badge>
                              <Badge variant="secondary">{ch}</Badge>
                              {camp ? <Badge variant="outline">{camp}</Badge> : null}
                              {l.opportunity_id ? <Badge>Linked to Opportunity</Badge> : null}
                            </div>
                            <div className="text-xs text-muted-foreground">
                              {l.company_name ? `${l.company_name} • ` : ""}
                              {l.email ? `${l.email} • ` : ""}
                              {l.phone ? `${l.phone} • ` : ""}
                              {l.source ? `source: ${l.source}` : ""}
                            </div>
                          </div>

                          <div className="flex gap-2 flex-wrap">
                            <Select value={l.stage} onValueChange={(v) => updateLeadStage(l.id, v)}>
                              <SelectTrigger className="w-40">
                                <SelectValue />
                              </SelectTrigger>
                              <SelectContent>
                                {STAGES.map((s) => (
                                  <SelectItem key={s.value} value={s.value}>
                                    {s.label}
                                  </SelectItem>
                                ))}
                              </SelectContent>
                            </Select>

                            <Button
                              disabled={!!l.opportunity_id || convertLoading === l.id}
                              onClick={() => convertToOpportunity(l)}
                            >
                              {convertLoading === l.id ? "Converting..." : l.opportunity_id ? "Converted" : "Convert → Opportunity"}
                            </Button>
                          </div>
                        </div>

                        {l.notes ? <div className="text-sm text-muted-foreground whitespace-pre-wrap">{l.notes}</div> : null}
                      </div>
                    );
                  })}
                </div>
              )}
            </CardContent>
          </Card>
        </TabsContent>

        {/* ===================== CHANNELS ===================== */}
        <TabsContent value="channels" className="space-y-4">
          <Card>
            <CardHeader>
              <CardTitle className="text-base">Channels</CardTitle>
            </CardHeader>
            <CardContent className="space-y-3">
              {loading ? (
                <Skeleton className="h-40 w-full" />
              ) : channels.length === 0 ? (
                <div className="text-sm text-muted-foreground">No channels yet. Create your first channel.</div>
              ) : (
                <div className="space-y-2">
                  {channels.map((c) => (
                    <div key={c.id} className="flex items-center justify-between rounded-lg border p-3">
                      <div className="space-y-1">
                        <div className="font-medium flex items-center gap-2">
                          {c.name}
                          <Badge variant="outline">{c.type}</Badge>
                          {!c.is_active ? <Badge variant="secondary">inactive</Badge> : null}
                        </div>
                        <div className="text-xs text-muted-foreground">Used to attribute leads & campaigns.</div>
                      </div>

                      <div className="flex gap-2">
                        <Button variant="outline" onClick={() => toggleChannelActive(c)}>
                          {c.is_active ? "Disable" : "Enable"}
                        </Button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </CardContent>
          </Card>
        </TabsContent>

        {/* ===================== INTEGRATIONS ===================== */}
        <TabsContent value="integrations" className="space-y-4">
          <Card>
            <CardHeader>
              <CardTitle className="text-base">Ads Integrations</CardTitle>
            </CardHeader>
            <CardContent className="space-y-4 text-sm">
              <div className="rounded-lg border p-4 space-y-2">
                <div className="font-medium">Meta Ads</div>
                <div className="text-muted-foreground">
                  Creates/updates campaigns + pulls leads (lead forms) into this funnel.
                </div>
                <div className="flex gap-2 flex-wrap">
                  <Button onClick={() => upsertIntegration("meta_ads")}>Mark Connected (UI placeholder)</Button>
                  <Button variant="outline" onClick={() => {
                    const i = integrations.find(x => x.provider === "meta_ads");
                    if (i) triggerSync(i);
                  }}>
                    Sync Now (queue job)
                  </Button>
                </div>
                {integrations.find((x) => x.provider === "meta_ads") ? (
                  <div className="text-xs text-muted-foreground">
                    Status: {integrations.find((x) => x.provider === "meta_ads")?.status}
                  </div>
                ) : null}
              </div>

              <div className="rounded-lg border p-4 space-y-2">
                <div className="font-medium">Google Ads</div>
                <div className="text-muted-foreground">
                  Pulls campaign/ad spend metrics and maps inbound leads using UTM / landing page forms.
                </div>
                <div className="flex gap-2 flex-wrap">
                  <Button onClick={() => upsertIntegration("google_ads")}>Mark Connected (UI placeholder)</Button>
                  <Button variant="outline" onClick={() => {
                    const i = integrations.find(x => x.provider === "google_ads");
                    if (i) triggerSync(i);
                  }}>
                    Sync Now (queue job)
                  </Button>
                </div>
                {integrations.find((x) => x.provider === "google_ads") ? (
                  <div className="text-xs text-muted-foreground">
                    Status: {integrations.find((x) => x.provider === "google_ads")?.status}
                  </div>
                ) : null}
              </div>

              <div className="text-xs text-muted-foreground">
                Note: The buttons above only store “connected” state + create sync job rows.
                The real sync is done by an Edge Function (see guidelines below).
              </div>
            </CardContent>
          </Card>
        </TabsContent>
      </Tabs>

      {/* ===================== MODAL: CREATE CHANNEL ===================== */}
      <Dialog open={channelModalOpen} onOpenChange={setChannelModalOpen}>
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>Create Channel</DialogTitle>
          </DialogHeader>

          <div className="space-y-3">
            <div className="space-y-1">
              <div className="text-sm font-medium">Name</div>
              <Input value={channelName} onChange={(e) => setChannelName(e.target.value)} placeholder="e.g., Webinar, Referral, TikTok, Event..." />
            </div>

            <div className="space-y-1">
              <div className="text-sm font-medium">Type</div>
              <Select value={channelType} onValueChange={(v) => setChannelType(v as any)}>
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="manual">manual</SelectItem>
                  <SelectItem value="other">other</SelectItem>
                </SelectContent>
              </Select>
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <Button variant="outline" onClick={() => setChannelModalOpen(false)}>
                Cancel
              </Button>
              <Button disabled={savingChannel} onClick={createChannel}>
                {savingChannel ? "Saving..." : "Create"}
              </Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>

      {/* ===================== MODAL: CREATE LEAD ===================== */}
      <Dialog open={leadModalOpen} onOpenChange={setLeadModalOpen}>
        <DialogContent className="sm:max-w-2xl">
          <DialogHeader>
            <DialogTitle>Create Lead (Hybrid)</DialogTitle>
          </DialogHeader>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="space-y-1">
              <div className="text-sm font-medium">Full Name</div>
              <Input value={leadDraft.full_name as string} onChange={(e) => setLeadDraft((p) => ({ ...p, full_name: e.target.value }))} />
            </div>

            <div className="space-y-1">
              <div className="text-sm font-medium">Company Name</div>
              <Input value={leadDraft.company_name as string} onChange={(e) => setLeadDraft((p) => ({ ...p, company_name: e.target.value }))} />
            </div>

            <div className="space-y-1">
              <div className="text-sm font-medium">Email</div>
              <Input value={leadDraft.email as string} onChange={(e) => setLeadDraft((p) => ({ ...p, email: e.target.value }))} />
            </div>

            <div className="space-y-1">
              <div className="text-sm font-medium">Phone</div>
              <Input value={leadDraft.phone as string} onChange={(e) => setLeadDraft((p) => ({ ...p, phone: e.target.value }))} />
            </div>

            <div className="space-y-1">
              <div className="text-sm font-medium">Title</div>
              <Input value={leadDraft.title as string} onChange={(e) => setLeadDraft((p) => ({ ...p, title: e.target.value }))} />
            </div>

            <div className="space-y-1">
              <div className="text-sm font-medium">Stage</div>
              <Select value={(leadDraft.stage as string) || "lead"} onValueChange={(v) => setLeadDraft((p) => ({ ...p, stage: v }))}>
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {STAGES.map((s) => (
                    <SelectItem key={s.value} value={s.value}>
                      {s.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            <div className="space-y-1">
              <div className="text-sm font-medium">Channel</div>
              <Select value={(leadDraft.channel_id as string) || ""} onValueChange={(v) => setLeadDraft((p) => ({ ...p, channel_id: v }))}>
                <SelectTrigger>
                  <SelectValue placeholder={channels.length ? "Select channel" : "Create a channel first"} />
                </SelectTrigger>
                <SelectContent>
                  {channels.filter((c) => c.is_active).map((c) => (
                    <SelectItem key={c.id} value={c.id}>
                      {c.name} ({c.type})
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            <div className="space-y-1 md:col-span-2">
              <div className="text-sm font-medium">Notes</div>
              <Textarea
                value={(leadDraft.notes as string) || ""}
                onChange={(e) => setLeadDraft((p) => ({ ...p, notes: e.target.value }))}
                placeholder="Context, pain points, meeting notes, etc."
              />
            </div>
          </div>

          <div className="flex justify-end gap-2 pt-2">
            <Button variant="outline" onClick={() => setLeadModalOpen(false)}>
              Cancel
            </Button>
            <Button disabled={savingLead} onClick={createLead}>
              {savingLead ? "Saving..." : "Create Lead"}
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}
