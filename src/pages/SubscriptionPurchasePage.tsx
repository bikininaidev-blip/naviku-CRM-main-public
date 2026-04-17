// SubscriptionPurchasePage.tsx
import React, { useCallback, useEffect, useMemo, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Separator } from "@/components/ui/separator";
import { Skeleton } from "@/components/ui/skeleton";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Progress } from "@/components/ui/progress";
import { useToast } from "@/hooks/use-toast";
import { CheckCircle2, CreditCard, ShieldAlert, Timer } from "lucide-react";

/**
 * SECURITY MODEL (IMPORTANT):
 * - Never create Xendit invoice from the browser.
 * - Browser calls a trusted backend (Supabase Edge Function / your API) that:
 *   1) verifies the logged-in user (JWT)
 *   2) resolves the user's client_id safely server-side (do NOT trust client_id from client)
 *   3) validates product_code exists & price matches DB
 *   4) creates invoice in your DB
 *   5) creates Xendit invoice using SECRET key (server-only)
 *   6) returns the Xendit invoice_url to redirect user
 *
 * - Payment confirmation should be handled by Xendit webhook -> server -> mark invoice paid -> apply purchase:
 *   - apply_default_subscription_purchase(...)
 *   - apply_ai_topup_purchase(...)
 *
 * This page only:
 * - shows packages from DB
 * - creates "checkout session" via edge function
 * - redirects to Xendit
 */

type ProductCategory = "DEFAULT_SUBSCRIPTION" | "AI_TOPUP";

type PackageRow = {
  id: string;
  category: ProductCategory;
  code: string;
  name: string;
  description: string | null;
  price_idr: number;
  // joined fields (nullable depending on category)
  duration_months?: number | null;
  included_ai_tokens?: number | null;
  tokens_granted?: number | null;
};

type ClientStatusRow = {
  client_id: string;
  remaining_ai_tokens: number | null;
  ai_tokens_expires_at: string | null;
  active_subscription_product_id: string | null;
  subscription_start_at: string | null;
  subscription_end_at: string | null;
  subscription_status: string | null;
};

// Format helpers
const formatIDR = (n: number) =>
  new Intl.NumberFormat("id-ID", { style: "currency", currency: "IDR", maximumFractionDigits: 0 }).format(n);

const formatDateTime = (iso: string | null) => {
  if (!iso) return "-";
  const d = new Date(iso);
  return new Intl.DateTimeFormat("id-ID", {
    year: "numeric",
    month: "short",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  }).format(d);
};

function clamp(n: number, min = 0, max = 100) {
  return Math.max(min, Math.min(max, n));
}

export default function SubscriptionPurchasePage() {
  const { toast } = useToast();

  const [loading, setLoading] = useState(true);
  const [creating, setCreating] = useState<string | null>(null); // product_code
  const [packages, setPackages] = useState<PackageRow[]>([]);
  const [status, setStatus] = useState<ClientStatusRow | null>(null);
  const [tokenPerChat, setTokenPerChat] = useState<number>(50);

  // ---- Resolve user & client identity (securely) ----
  // We only use this for UI filtering; backend must re-resolve client_id itself.
  const [clientId, setClientId] = useState<string | null>(null);

  const fetchClientId = useCallback(async () => {
    // Best practice: store an immutable "client_id text" for each user in a table linked to auth.users
    // Example: user_profiles.client_code or client_identifier table.
    // This code tries common places but backend must NOT trust this value.
    const { data: auth } = await supabase.auth.getUser();
    const userId = auth?.user?.id;
    if (!userId) {
      setClientId(null);
      return;
    }

    // Try to read from user_profiles if exists
    // Adjust fields to match your schema (example: client_code text)
    const { data: profile, error } = await supabase
      // @ts-ignore - your project types may differ
      .from("user_profiles")
      .select("client_id, user_id")
      .eq("user_id", userId)
      .maybeSingle();

    if (error) {
      // fallback to user id (not ideal, but prevents blank UI)
      setClientId(userId);
      return;
    }

    const resolved =
      (profile as any)?.client_id || // might be uuid in your schema; not ideal for "client_id text"
      "no_client_id"; // fallback placeholder

    setClientId(String(resolved));
  }, []);

  const fetchPricing = useCallback(async () => {
    const { data, error } = await supabase
      // @ts-ignore
      .from("ai_token_pricing")
      .select("token_per_chat, is_active")
      .eq("is_active", true)
      .order("effective_from", { ascending: false })
      .limit(1)
      .maybeSingle();

    if (!error && data?.token_per_chat) setTokenPerChat(Number(data.token_per_chat));
  }, []);

  const fetchPackages = useCallback(async () => {
    // We load products + join package details.
    // If your RLS blocks it, expose a view or an RPC to return only public package info.
    const { data: products, error: e1 } = await supabase
      // @ts-ignore
      .from("products")
      .select("id, category, code, name, description, price_idr, is_active")
      .eq("is_active", true)
      .in("category", ["DEFAULT_SUBSCRIPTION", "AI_TOPUP"])
      .order("price_idr", { ascending: true });

    if (e1) throw e1;

    const productIds = (products ?? []).map((p: any) => p.id);

    const [defaultsRes, topupsRes] = await Promise.all([
      supabase
        // @ts-ignore
        .from("subscription_default_packages")
        .select("product_id, duration_months, included_ai_tokens")
        .in("product_id", productIds),
      supabase
        // @ts-ignore
        .from("ai_topup_packages")
        .select("product_id, tokens_granted")
        .in("product_id", productIds),
    ]);

    if (defaultsRes.error) throw defaultsRes.error;
    if (topupsRes.error) throw topupsRes.error;

    const defaultByProduct = new Map<string, any>();
    (defaultsRes.data ?? []).forEach((r: any) => defaultByProduct.set(r.product_id, r));

    const topupByProduct = new Map<string, any>();
    (topupsRes.data ?? []).forEach((r: any) => topupByProduct.set(r.product_id, r));

    const merged: PackageRow[] = (products ?? []).map((p: any) => ({
      id: p.id,
      category: p.category,
      code: p.code,
      name: p.name,
      description: p.description,
      price_idr: Number(p.price_idr),
      duration_months: defaultByProduct.get(p.id)?.duration_months ?? null,
      included_ai_tokens: defaultByProduct.get(p.id)?.included_ai_tokens ?? null,
      tokens_granted: topupByProduct.get(p.id)?.tokens_granted ?? null,
    }));

    setPackages(merged);
  }, []);

  const fetchStatus = useCallback(async () => {
    if (!clientId) return;

    // Prefer querying view v_client_subscription_status
    const { data, error } = await supabase
      // @ts-ignore
      .from("v_client_subscription_status")
      .select(
        "client_id, remaining_ai_tokens, ai_tokens_expires_at, active_subscription_product_id, subscription_start_at, subscription_end_at, subscription_status"
      )
      .eq("client_id", clientId)
      .maybeSingle();

    // If view row doesn't exist yet (no wallet), show empty state
    if (error) {
      setStatus(null);
      return;
    }
    setStatus((data as any) ?? null);
  }, [clientId]);

  const refreshAll = useCallback(async () => {
    setLoading(true);
    try {
      await fetchClientId();
    } finally {
      setLoading(false);
    }
  }, [fetchClientId]);

  useEffect(() => {
    refreshAll();
  }, [refreshAll]);

  useEffect(() => {
    if (!clientId) return;
    (async () => {
      setLoading(true);
      try {
        await Promise.all([fetchPricing(), fetchPackages(), fetchStatus()]);
      } catch (e: any) {
        toast({
          variant: "destructive",
          title: "Failed to load subscription data",
          description: e?.message ?? "Please try again.",
        });
      } finally {
        setLoading(false);
      }
    })();
  }, [clientId, fetchPricing, fetchPackages, fetchStatus, toast]);

  const defaultPackages = useMemo(
    () => packages.filter((p) => p.category === "DEFAULT_SUBSCRIPTION"),
    [packages]
  );
  const topupPackages = useMemo(() => packages.filter((p) => p.category === "AI_TOPUP"), [packages]);

  // Token health bar heuristic (UI-only)
  const tokenHealth = useMemo(() => {
    const remaining = status?.remaining_ai_tokens ?? 0;
    // Rough “good” = 1,000 chats worth
    const target = tokenPerChat * 1000;
    const pct = target > 0 ? (remaining / target) * 100 : 0;
    return clamp(pct, 0, 100);
  }, [status, tokenPerChat]);

  const hasActiveSub = useMemo(() => {
    if (!status?.subscription_end_at) return false;
    return new Date(status.subscription_end_at).getTime() > Date.now();
  }, [status]);

  const startCheckout = useCallback(
    async (productCode: string) => {
      setCreating(productCode);
      try {
        /**
         * IMPORTANT SECURITY:
         * - We DO NOT send price from client.
         * - We ideally do NOT send client_id from client.
         * - Backend uses auth JWT -> finds client_id -> validates product_code & price -> creates invoice -> creates Xendit invoice.
         *
         * Create a Supabase Edge Function named: create-xendit-invoice
         * Expected response: { invoice_url: string, invoice_id: string }
         */
        const { data, error } = await supabase.functions.invoke("create-xendit-invoice", {
          body: {
            product_code: productCode,
            // optional: return_url could be set server-side too
            // return_url: `${window.location.origin}/subscription?paid=1`
          },
        });

        if (error) throw error;
        const invoiceUrl = (data as any)?.invoice_url;
        if (!invoiceUrl) throw new Error("Missing invoice_url from server.");

        // Redirect to Xendit hosted invoice / checkout
        window.location.assign(invoiceUrl);
      } catch (e: any) {
        toast({
          variant: "destructive",
          title: "Checkout failed",
          description: e?.message ?? "Unable to create payment link.",
        });
      } finally {
        setCreating(null);
      }
    },
    [toast]
  );

  return (
    <div className="w-full max-w-6xl mx-auto p-4 sm:p-6 space-y-6">
      <div className="flex flex-col gap-2">
        <h1 className="text-2xl font-semibold">Subscription & AI Tokens</h1>
        <p className="text-muted-foreground">
          Purchase a default CRM+AI plan to activate AI features. Top-ups share the same expiry as your active plan.
        </p>
      </div>

      <Alert>
        <ShieldAlert className="h-4 w-4" />
        <AlertTitle>Security notice</AlertTitle>
        <AlertDescription>
          Payments are processed on Xendit. Your token balance will update after Xendit confirms payment to our secure payment gateaway.
        </AlertDescription>
      </Alert>

      {/* Status Row */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        <Card className="lg:col-span-2">
          <CardHeader className="pb-2">
            <CardTitle className="flex items-center justify-between gap-3">
              <span>Current Status</span>
              {hasActiveSub ? (
                <Badge className="gap-1">
                  <CheckCircle2 className="h-4 w-4" />
                  Active
                </Badge>
              ) : (
                <Badge variant="secondary" className="gap-1">
                  <Timer className="h-4 w-4" />
                  Inactive
                </Badge>
              )}
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            {loading ? (
              <div className="space-y-3">
                <Skeleton className="h-4 w-2/3" />
                <Skeleton className="h-4 w-1/2" />
                <Skeleton className="h-10 w-full" />
              </div>
            ) : (
              <>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  {/* <div>
                    <div className="text-sm text-muted-foreground">Client ID</div>
                    <div className="font-mono text-sm break-all">{clientId ?? "-"}</div>
                  </div> */}
                  <div>
                    <div className="text-sm text-muted-foreground">Token cost per chat</div>
                    <div className="font-medium">{tokenPerChat} tokens / unique conversation</div>
                  </div>
                  <div>
                    <div className="text-sm text-muted-foreground">Subscription end</div>
                    <div className="font-medium">{formatDateTime(status?.subscription_end_at ?? null)}</div>
                  </div>
                  <div>
                    <div className="text-sm text-muted-foreground">Token expiry</div>
                    <div className="font-medium">{formatDateTime(status?.ai_tokens_expires_at ?? null)}</div>
                  </div>
                </div>

                <Separator />

                {/* Remaining tokens */}
                <div className="space-y-2">
                  <div className="flex items-end justify-between gap-3">
                    <div>
                      <div className="text-sm text-muted-foreground">Remaining AI Tokens</div>
                      <div className="text-2xl font-semibold">
                        {(status?.remaining_ai_tokens ?? 0).toLocaleString("id-ID")}
                      </div>
                    </div>
                    <Badge variant="outline">Health</Badge>
                  </div>
                  <Progress value={tokenHealth} />
                  <div className="text-xs text-muted-foreground">
                    If your default subscription expires, tokens reset to 0.
                  </div>
                </div>
              </>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="pb-2">
            <CardTitle>What happens on expiry?</CardTitle>
          </CardHeader>
          <CardContent className="text-sm text-muted-foreground space-y-2">
            <div>• AI is available only while your default CRM+AI plan is active.</div>
            <div>• Top-up tokens follow your plan expiry date.</div>
            <div>• If you don’t renew, remaining tokens are cleared and reset.</div>
          </CardContent>
        </Card>
      </div>

      {/* Packages */}
      <Tabs defaultValue="default" className="space-y-4">
        <TabsList>
          <TabsTrigger value="default">Default Plan</TabsTrigger>
          <TabsTrigger value="topup">Top Up Tokens</TabsTrigger>
        </TabsList>

        <TabsContent value="default" className="space-y-4">
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            {loading
              ? Array.from({ length: 3 }).map((_, i) => (
                  <Card key={i}>
                    <CardHeader>
                      <Skeleton className="h-5 w-2/3" />
                      <Skeleton className="h-4 w-1/2" />
                    </CardHeader>
                    <CardContent className="space-y-3">
                      <Skeleton className="h-8 w-2/3" />
                      <Skeleton className="h-10 w-full" />
                    </CardContent>
                  </Card>
                ))
              : defaultPackages.map((p) => (
                  <Card key={p.code} className="flex flex-col">
                    <CardHeader className="pb-2">
                      <CardTitle className="flex items-start justify-between gap-3">
                        <span className="leading-tight">{p.name}</span>
                        <Badge variant="secondary">{p.duration_months ?? "-"} mo</Badge>
                      </CardTitle>
                      <div className="text-sm text-muted-foreground">{p.description ?? "—"}</div>
                    </CardHeader>

                    <CardContent className="flex-1 flex flex-col gap-4">
                      <div className="space-y-1">
                        <div className="text-sm text-muted-foreground">Price</div>
                        <div className="text-xl font-semibold">{formatIDR(p.price_idr)}</div>
                      </div>

                      <div className="space-y-1">
                        <div className="text-sm text-muted-foreground">Included tokens</div>
                        <div className="font-medium">
                          {(p.included_ai_tokens ?? 0).toLocaleString("id-ID")} tokens
                        </div>
                        <div className="text-xs text-muted-foreground">
                          ≈ {Math.floor((p.included_ai_tokens ?? 0) / tokenPerChat).toLocaleString("id-ID")} chats
                        </div>
                      </div>

                      <div className="mt-auto">
                        <Button
                          className="w-full gap-2"
                          onClick={() => startCheckout(p.code)}
                          disabled={!!creating}
                        >
                          <CreditCard className="h-4 w-4" />
                          {creating === p.code ? "Creating invoice..." : "Purchase & Pay"}
                        </Button>
                        <div className="mt-2 text-xs text-muted-foreground">
                          If you purchase before current plan ends, the new plan end date becomes the latest plan end date.
                        </div>
                      </div>
                    </CardContent>
                  </Card>
                ))}
          </div>
        </TabsContent>

        <TabsContent value="topup" className="space-y-4">
          {!loading && !hasActiveSub && (
            <Alert>
              <ShieldAlert className="h-4 w-4" />
              <AlertTitle>Default plan required</AlertTitle>
              <AlertDescription>
                You need an active default CRM+AI plan before purchasing top-ups.
              </AlertDescription>
            </Alert>
          )}

          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            {loading
              ? Array.from({ length: 5 }).map((_, i) => (
                  <Card key={i}>
                    <CardHeader>
                      <Skeleton className="h-5 w-2/3" />
                      <Skeleton className="h-4 w-1/2" />
                    </CardHeader>
                    <CardContent className="space-y-3">
                      <Skeleton className="h-8 w-2/3" />
                      <Skeleton className="h-10 w-full" />
                    </CardContent>
                  </Card>
                ))
              : topupPackages.map((p) => (
                  <Card key={p.code} className="flex flex-col">
                    <CardHeader className="pb-2">
                      <CardTitle className="flex items-start justify-between gap-3">
                        <span className="leading-tight">{p.name}</span>
                        <Badge variant="outline">Top-up</Badge>
                      </CardTitle>
                      <div className="text-sm text-muted-foreground">{p.description ?? "—"}</div>
                    </CardHeader>

                    <CardContent className="flex-1 flex flex-col gap-4">
                      <div className="space-y-1">
                        <div className="text-sm text-muted-foreground">Price</div>
                        <div className="text-xl font-semibold">{formatIDR(p.price_idr)}</div>
                      </div>

                      <div className="space-y-1">
                        <div className="text-sm text-muted-foreground">Tokens granted</div>
                        <div className="font-medium">
                          {(p.tokens_granted ?? 0).toLocaleString("id-ID")} tokens
                        </div>
                        <div className="text-xs text-muted-foreground">
                          ≈ {Math.floor((p.tokens_granted ?? 0) / tokenPerChat).toLocaleString("id-ID")} chats
                        </div>
                        <div className="text-xs text-muted-foreground">
                          Expires with your plan: {formatDateTime(status?.subscription_end_at ?? null)}
                        </div>
                      </div>

                      <div className="mt-auto">
                        <Button
                          className="w-full gap-2"
                          variant={hasActiveSub ? "default" : "secondary"}
                          onClick={() => startCheckout(p.code)}
                          disabled={!hasActiveSub || !!creating}
                        >
                          <CreditCard className="h-4 w-4" />
                          {creating === p.code ? "Creating invoice..." : "Top Up & Pay"}
                        </Button>
                        {!hasActiveSub && (
                          <div className="mt-2 text-xs text-muted-foreground">
                            Activate a default plan first.
                          </div>
                        )}
                      </div>
                    </CardContent>
                  </Card>
                ))}
          </div>
        </TabsContent>
      </Tabs>

      {/* <Card>
        <CardHeader className="pb-2">
          <CardTitle className="text-base">Implementation checklist (server-side)</CardTitle>
        </CardHeader>
        <CardContent className="text-sm text-muted-foreground space-y-2">
          <div>1) Supabase Edge Function: <span className="font-mono">create-xendit-invoice</span> (uses Xendit SECRET key)</div>
          <div>2) Xendit Webhook endpoint (Edge Function): verify signature → mark invoice PAID → apply purchase RPC</div>
          <div>3) RLS: customers can read only their own client_id rows; restrict product table or expose safe view</div>
          <div>4) Never trust client-provided <span className="font-mono">client_id</span> or <span className="font-mono">price</span> for checkout</div>
        </CardContent>
      </Card> */}
    </div>
  );
}
