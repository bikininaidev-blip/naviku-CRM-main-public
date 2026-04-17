// SubscriptionOverviewPage.tsx
import React, { useEffect, useMemo, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Progress } from "@/components/ui/progress";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Skeleton } from "@/components/ui/skeleton";
import { toast } from "@/hooks/use-toast";
import { RefreshCw, Receipt, Calendar, Coins } from "lucide-react";
import { useAuth } from "@/hooks/useAuth";
import { useProfile } from "@/hooks/useProfile";

type SubscriptionStatusRow = {
  client_id: string;
  remaining_ai_tokens: number | string | null;
  ai_tokens_expires_at: string | null;
  active_subscription_product_id: string | null;
  subscription_start_at: string | null;
  subscription_end_at: string | null;
  subscription_status: "ACTIVE" | "EXPIRED" | "CANCELLED" | string | null;
};

type PurchaseHistoryRow = {
  client_id: string;
  invoice_id: string;
  invoice_status: string;
  total_idr: number;
  issued_at: string;
  paid_at: string | null;
  items: Array<{
    product_code: string;
    product_name: string;
    category: string;
    qty: number;
    unit_price_idr: number;
    line_total_idr: number;
  }>;
};

function formatIDR(value: number) {
  try {
    return new Intl.NumberFormat("id-ID", {
      style: "currency",
      currency: "IDR",
      maximumFractionDigits: 0,
    }).format(value);
  } catch {
    return `IDR ${value.toLocaleString("id-ID")}`;
  }
}

function formatDateTime(iso: string | null) {
  if (!iso) return "-";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString("id-ID", {
    year: "numeric",
    month: "short",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function daysLeft(iso: string | null) {
  if (!iso) return null;
  const end = new Date(iso).getTime();
  const now = Date.now();
  if (Number.isNaN(end)) return null;
  return Math.ceil((end - now) / (1000 * 60 * 60 * 24));
}

function statusBadgeColor(status: string) {
  const s = (status || "").toUpperCase();
  if (s === "PAID" || s === "ACTIVE") return "default";
  if (s === "ISSUED" || s === "DRAFT" || s === "PENDING") return "secondary";
  if (s === "EXPIRED" || s === "VOID" || s === "FAILED" || s === "CANCELLED")
    return "destructive";
  return "outline";
}

function toNumber(v: number | string | null | undefined) {
  if (v == null) return 0;
  if (typeof v === "number") return Number.isFinite(v) ? v : 0;
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
}

export default function SubscriptionOverviewPage() {
  const { user } = useAuth();
  const { profile } = useProfile();

  const [clientId, setClientId] = useState<string>("");

  const [loading, setLoading] = useState(false);
  const [status, setStatus] = useState<SubscriptionStatusRow | null>(null);
  const [history, setHistory] = useState<PurchaseHistoryRow[]>([]);

  const expiryDaysLeft = useMemo(
    () =>
      daysLeft(
        status?.subscription_end_at ?? status?.ai_tokens_expires_at ?? null
      ),
    [status]
  );

  // derive client_id text used by billing system
  useEffect(() => {
    const loadClientId = async () => {
      try {
        if (!user || !profile?.client_id) {
          setClientId("");
          return;
        }

        // Map user_profiles.client_id (uuid) -> client_identifier.client_id (text code)
        const { data, error } = await supabase
          .from("client_identifier")
          .select("client_id")
          .eq("client_uuid", profile.client_id)
          .maybeSingle();

        if (error) throw error;

        if (!data?.client_id) {
          setClientId("");
          return;
        }

        setClientId(data.client_id);
      } catch (e: any) {
        console.error(e);
        toast({
          title: "Failed to resolve client",
          description:
            e?.message ??
            "Could not map your profile client_id to billing client_id.",
          variant: "destructive",
        });
        setClientId("");
      }
    };

    loadClientId();
  }, [user, profile?.client_id]);

  const fetchAll = async (cid: string) => {
    const trimmed = (cid || "").trim();
    if (!trimmed) return;

    setLoading(true);
    try {
      // 1) subscription + wallet status
      const { data: statusRow, error: statusErr } = await supabase
        .from("v_client_subscription_status")
        .select("*")
        .eq("client_id", trimmed)
        .maybeSingle();

      if (statusErr) throw statusErr;
      setStatus((statusRow as any) ?? null);

      // 2) purchase history
      const { data: hist, error: histErr } = await supabase
        .from("v_client_purchase_history")
        .select("*")
        .eq("client_id", trimmed)
        .order("issued_at", { ascending: false });

      if (histErr) throw histErr;
      setHistory((hist as any) ?? []);
    } catch (e: any) {
      console.error(e);
      toast({
        title: "Failed to load subscription data",
        description: e?.message ?? "Unknown error",
        variant: "destructive",
      });
      setStatus(null);
      setHistory([]);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (clientId) fetchAll(clientId);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [clientId]);

  const hasActive =
    (status?.subscription_status || "").toUpperCase() === "ACTIVE" &&
    !!status?.subscription_end_at;

  const remainingTokens = toNumber(status?.remaining_ai_tokens);

  // health bar baseline:
  // - if active subscription, assume baseline = default included tokens for that package,
  //   but we don't have it here. So we use a pragmatic baseline:
  //   show progress up to 100k minimum (so bar is meaningful), scaling if user has more.
  const tokenBaseline = useMemo(() => {
    // minimum baseline 100k, or next round-up of remaining tokens
    const minBase = 100_000;
    if (remainingTokens <= 0) return minBase;
    if (remainingTokens <= minBase) return minBase;

    // scale baseline to keep bar informative: round up to nearest 100k
    const step = 100_000;
    return Math.ceil(remainingTokens / step) * step;
  }, [remainingTokens]);

  const tokenProgress = useMemo(() => {
    if (tokenBaseline <= 0) return 0;
    const pct = (remainingTokens / tokenBaseline) * 100;
    return Math.max(0, Math.min(100, pct));
  }, [remainingTokens, tokenBaseline]);

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="text-2xl font-semibold">Subscription & AI Usage</h1>
          <p className="text-sm text-muted-foreground">
            View your purchases, remaining AI tokens, and subscription expiry.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <Button
            variant="secondary"
            onClick={() => clientId && fetchAll(clientId)}
            disabled={!clientId || loading}
          >
            <RefreshCw className="mr-2 h-4 w-4" />
            Refresh
          </Button>
        </div>
      </div>

      {/* Remaining AI Tokens - FULL ROW */}
      <Card>
        <CardHeader className="flex flex-row items-center justify-between space-y-0">
          <CardTitle className="flex items-center gap-2">
            <Coins className="h-5 w-5" />
            Remaining AI Tokens
          </CardTitle>
          <Badge variant={statusBadgeColor(status?.subscription_status || "") as any}>
            {(status?.subscription_status || "UNKNOWN").toString()}
          </Badge>
        </CardHeader>
        <CardContent>
          {loading ? (
            <div className="space-y-3">
              <Skeleton className="h-8 w-40" />
              <Skeleton className="h-4 w-full" />
              <Skeleton className="h-4 w-1/2" />
            </div>
          ) : !clientId ? (
            <div className="text-sm text-muted-foreground">
              Your account is not linked to a client yet.
            </div>
          ) : (
            <div className="space-y-3">
              <div className="flex flex-col gap-2 sm:flex-row sm:items-end sm:justify-between">
                <div>
                  <div className="text-3xl font-semibold">
                    {remainingTokens.toLocaleString("id-ID")}
                  </div>
                  <div className="text-xs text-muted-foreground">
                    Tokens deducted only once per unique conversation (1 chat).
                  </div>
                </div>

                <div className="text-sm text-muted-foreground sm:text-right">
                  <div>
                    Baseline:{" "}
                    <span className="font-medium">
                      {tokenBaseline.toLocaleString("id-ID")}
                    </span>
                  </div>
                  <div className="text-xs">
                    Health bar scales automatically
                  </div>
                </div>
              </div>

              <Progress value={tokenProgress} />

              <div className="flex flex-col gap-1 text-xs text-muted-foreground sm:flex-row sm:items-center sm:justify-between">
                <span>
                  {tokenProgress.toFixed(0)}% of baseline
                </span>
                <span>
                  {hasActive
                    ? "Active subscription — tokens follow subscription end."
                    : "No active subscription — AI may be disabled and tokens can reset after expiry."}
                </span>
              </div>
            </div>
          )}
        </CardContent>
      </Card>

      {/* Other two info cards */}
      <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
        <Card>
          <CardHeader className="flex flex-row items-center justify-between space-y-0">
            <CardTitle className="text-sm font-medium">
              Subscription Expiry
            </CardTitle>
            <Calendar className="h-4 w-4 text-muted-foreground" />
          </CardHeader>
          <CardContent>
            {loading ? (
              <Skeleton className="h-8 w-44" />
            ) : (
              <>
                <div className="text-sm text-muted-foreground">Active until</div>
                <div className="mt-1 text-base font-medium">
                  {formatDateTime(status?.subscription_end_at)}
                </div>
                <div className="mt-2 text-xs text-muted-foreground">
                  {expiryDaysLeft == null
                    ? "-"
                    : expiryDaysLeft <= 0
                    ? "Expired"
                    : `${expiryDaysLeft} days left`}
                </div>
              </>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="flex flex-row items-center justify-between space-y-0">
            <CardTitle className="text-sm font-medium">AI Token Expiry</CardTitle>
            <Badge variant={statusBadgeColor(hasActive ? "ACTIVE" : "EXPIRED") as any}>
              {hasActive ? "ACTIVE" : "INACTIVE"}
            </Badge>
          </CardHeader>
          <CardContent>
            {loading ? (
              <Skeleton className="h-8 w-44" />
            ) : (
              <>
                <div className="text-sm text-muted-foreground">
                  Tokens expire at
                </div>
                <div className="mt-1 text-base font-medium">
                  {formatDateTime(status?.ai_tokens_expires_at)}
                </div>
                <div className="mt-2 text-xs text-muted-foreground">
                  {hasActive
                    ? "Topups expire together with the subscription end date."
                    : "No active subscription — tokens may be reset after expiry."}
                </div>
              </>
            )}
          </CardContent>
        </Card>
      </div>

      {/* PURCHASE HISTORY */}
      <Card>
        <CardHeader className="flex flex-row items-center justify-between">
          <CardTitle className="flex items-center gap-2">
            <Receipt className="h-5 w-5" />
            Purchase History
          </CardTitle>
          <div className="text-sm text-muted-foreground">
            {loading ? "Loading..." : `${history.length} invoice(s)`}
          </div>
        </CardHeader>

        <CardContent>
          {loading ? (
            <div className="space-y-3">
              <Skeleton className="h-10 w-full" />
              <Skeleton className="h-10 w-full" />
              <Skeleton className="h-10 w-full" />
            </div>
          ) : history.length === 0 ? (
            <div className="text-sm text-muted-foreground">
              No purchases found.
            </div>
          ) : (
            <div className="space-y-6">
              {history.map((inv) => (
                <div key={inv.invoice_id} className="rounded-lg border p-4">
                  <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                    <div className="space-y-1">
                      <div className="flex items-center gap-2">
                        <div className="font-semibold">
                          Invoice #{inv.invoice_id.slice(0, 8).toUpperCase()}
                        </div>
                        <Badge
                          variant={statusBadgeColor(inv.invoice_status) as any}
                        >
                          {inv.invoice_status}
                        </Badge>
                      </div>
                      <div className="text-xs text-muted-foreground">
                        Issued: {formatDateTime(inv.issued_at)}{" "}
                        {inv.paid_at ? `• Paid: ${formatDateTime(inv.paid_at)}` : ""}
                      </div>
                    </div>
                    <div className="text-right">
                      <div className="text-sm text-muted-foreground">Total</div>
                      <div className="text-lg font-semibold">
                        {formatIDR(inv.total_idr)}
                      </div>
                    </div>
                  </div>

                  <div className="mt-4">
                    <Table>
                      <TableHeader>
                        <TableRow>
                          <TableHead>Item</TableHead>
                          <TableHead className="w-[120px]">Category</TableHead>
                          <TableHead className="w-[80px] text-right">
                            Qty
                          </TableHead>
                          <TableHead className="w-[160px] text-right">
                            Unit
                          </TableHead>
                          <TableHead className="w-[160px] text-right">
                            Line Total
                          </TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {(inv.items || []).map((it, idx) => (
                          <TableRow key={`${inv.invoice_id}-${idx}`}>
                            <TableCell>
                              <div className="font-medium">
                                {it.product_name}
                              </div>
                              <div className="text-xs text-muted-foreground">
                                {it.product_code}
                              </div>
                            </TableCell>
                            <TableCell>
                              <Badge variant="secondary">{it.category}</Badge>
                            </TableCell>
                            <TableCell className="text-right">{it.qty}</TableCell>
                            <TableCell className="text-right">
                              {formatIDR(it.unit_price_idr)}
                            </TableCell>
                            <TableCell className="text-right">
                              {formatIDR(it.line_total_idr)}
                            </TableCell>
                          </TableRow>
                        ))}
                      </TableBody>
                    </Table>
                  </div>
                </div>
              ))}
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
