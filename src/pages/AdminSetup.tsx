import React, { useEffect, useMemo, useRef, useState } from "react";
import { supabase, SUPABASE_FUNCTIONS_BASE } from "@/integrations/supabase/client";

/**
 * AdminDashboard.tsx
 * Uses Supabase Edge Function as backend.
 *
 * Requirements:
 * - You already have SQL RPC: public.admin_upsert_entities(p_action, p_payload)
 * - You deploy edge function named: admin-dashboard
 * - You have a normal Supabase client auth session in the app (user logged in)
 *
 * Env:
 * - VITE_SUPABASE_URL
 * - VITE_SUPABASE_ANON_KEY
 * - VITE_SUPABASE_FUNCTIONS_BASE (optional) -> default: `${SUPABASE_URL}/functions/v1`
 */

type UUID = string;

type ClientRow = { id: UUID; name: string | null; created_at: string };
type DivisionRow = {
  id: UUID;
  name: string;
  client_id: UUID | null;
  is_active: boolean;
  created_at?: string;
};
type UserProfileRow = {
  user_id: UUID;
  full_name: string;
  email: string | null;
  phone: string | null;
  role: string;
  division_id: UUID | null;
  client_id: UUID | null;
  manager_id: UUID | null;
  user_approved: boolean | null;
  created_at?: string;
};
type WhatsappRow = {
  id?: UUID;
  user_id: UUID;
  whatsapp_number?: string | null;
  phone?: string | null;
  notes?: string | null;
  created_at?: string;
};

type RefreshAllResponse = {
  clients: ClientRow[];
  divisions: DivisionRow[];
  users: UserProfileRow[];
  whatsappIds: WhatsappRow[];
};

type ToastState = { show: boolean; ok: boolean; message: string };
type TabKey = "clients" | "divisions" | "users" | "whatsapp";

const cx = (...cls: Array<string | false | null | undefined>) => cls.filter(Boolean).join(" ");
const formatDate = (iso?: string) => (iso ? new Date(iso).toLocaleString() : "");

// ✅ WhatsApp normalization barrier: normalize to 62xxxxxxxx
const normalizeWhatsappTo62 = (raw: string) => {
  let s = String(raw || "").trim();
  s = s.replace(/[^\d]/g, "");
  if (!s) return "";
  if (s.startsWith("0")) s = "62" + s.slice(1);
  else if (s.startsWith("8")) s = "62" + s;
  return s;
};

// Functions base: either provided, or default Supabase Functions endpoint
async function edgeFetch<T>(path: string, init?: RequestInit): Promise<T> {
  const { data: sessionData, error: sessErr } = await supabase.auth.getSession();
  if (sessErr) throw new Error(sessErr.message);

  const token = sessionData.session?.access_token;
  if (!token) throw new Error("Not logged in (no access token)");

  const res = await fetch(`${SUPABASE_FUNCTIONS_BASE}/admin-dashboard${path}`, {
    ...init,
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${token}`,
      ...(init?.headers || {}),
    },
  });

  const text = await res.text();
  let data: any = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = text;
  }

  if (!res.ok) throw new Error(data?.message || data || `Request failed (${res.status})`);
  return data as T;
}

type LoadingMeta = {
  title?: string;
  sub?: string;
  buttonRef?: React.RefObject<HTMLButtonElement | null>;
};

export default function AdminDashboard() {
  const [tab, setTab] = useState<TabKey>("clients");
  const [toast, setToast] = useState<ToastState>({ show: false, ok: true, message: "" });

  // ✅ Global single-flight loading
  const [loading, setLoading] = useState(false);
  const [loadingTitle, setLoadingTitle] = useState("Working...");
  const [loadingSub, setLoadingSub] = useState("Please wait to avoid double input.");
  const loadingTimerRef = useRef<number | null>(null);
  const inFlightBtnRef = useRef<HTMLButtonElement | null>(null);
  const inFlightBtnHtmlRef = useRef<string>("");

  const [data, setData] = useState<RefreshAllResponse>({
    clients: [],
    divisions: [],
    users: [],
    whatsappIds: [],
  });

  // Create Client
  const [clientName, setClientName] = useState("");

  // Create Division
  const [divisionClientId, setDivisionClientId] = useState<UUID>("");
  const [divisionName, setDivisionName] = useState("");
  const [divisionCode, setDivisionCode] = useState("");
  const [divisionDesc, setDivisionDesc] = useState("");

  // Create User
  const [userEmail, setUserEmail] = useState("");
  const [userFullName, setUserFullName] = useState("");
  const [userPhone, setUserPhone] = useState("");
  const [userClientId, setUserClientId] = useState<UUID>("");
  const [userDivisionId, setUserDivisionId] = useState<UUID>("");
  const [userRole, setUserRole] = useState("account_manager");
  const [userManagerId, setUserManagerId] = useState("");
  const [tempPassword, setTempPassword] = useState("");

  // Approve User (✅ now via combobox)
  const [approveUserId, setApproveUserId] = useState("");

  // Update User Profile (✅ now via combobox + autofill)
  const [updateUserId, setUpdateUserId] = useState("");
  const [updateRole, setUpdateRole] = useState<string>("");
  const [updateClientId, setUpdateClientId] = useState<UUID>("");
  const [updateDivisionId, setUpdateDivisionId] = useState<UUID>("");
  const [updateManagerId, setUpdateManagerId] = useState("");

  // WhatsApp (✅ now via combobox + autopopulate)
  const [waUserId, setWaUserId] = useState("");
  const [waNumber, setWaNumber] = useState("");
  const [waNotes, setWaNotes] = useState("");

  const clients = data.clients || [];
  const divisions = data.divisions || [];
  const users = data.users || [];
  const whatsappIds = data.whatsappIds || [];

  const whatsappByUserId = useMemo(() => {
    const m = new Map<string, WhatsappRow>();
    (whatsappIds || []).forEach((w) => {
      if (w?.user_id) m.set(w.user_id, w);
    });
    return m;
  }, [whatsappIds]);

  const divisionOptions = useMemo(
    () => divisions.map((d) => ({ value: d.id, label: `${d.name} (${d.client_id || "no-client"})` })),
    [divisions]
  );

  const pendingUsers = useMemo(() => users.filter((u) => !u.user_approved), [users]);
  const managerHeadUsers = useMemo(
    () => users.filter((u) => u.role === "manager" || u.role === "head"),
    [users]
  );

  const showToast = (message: string, ok = true) => {
    setToast({ show: true, ok, message });
    window.setTimeout(() => setToast((t) => ({ ...t, show: false })), 2400);
  };

  // ✅ Global loading helpers (single-flight + button spinner + timeout failsafe)
  const stopLoading = () => {
    setLoading(false);

    if (loadingTimerRef.current) {
      window.clearTimeout(loadingTimerRef.current);
      loadingTimerRef.current = null;
    }

    if (inFlightBtnRef.current) {
      inFlightBtnRef.current.innerHTML = inFlightBtnHtmlRef.current || inFlightBtnRef.current.innerHTML;
    }
    inFlightBtnRef.current = null;
    inFlightBtnHtmlRef.current = "";
  };

  const startLoading = (meta?: LoadingMeta) => {
    if (loading) return false;
    setLoading(true);

    setLoadingTitle(meta?.title || "Working...");
    setLoadingSub(meta?.sub || "Please wait to avoid double input.");

    // button spinner
    const btn = meta?.buttonRef?.current ?? null;
    if (btn) {
      inFlightBtnRef.current = btn;
      inFlightBtnHtmlRef.current = btn.innerHTML;
      btn.innerHTML = `<span class="inline-block h-4 w-4 rounded-full border-2 border-white/35 border-t-white/95 animate-spin align-middle"></span><span class="ml-2">Processing...</span>`;
    }

    // failsafe unlock
    if (loadingTimerRef.current) window.clearTimeout(loadingTimerRef.current);
    loadingTimerRef.current = window.setTimeout(() => {
      stopLoading();
      showToast("Request timed out. Please try again.", false);
    }, 30000);

    return true;
  };

  const runSingleFlight = async <T,>(fn: () => Promise<T>, meta?: LoadingMeta) => {
    const ok = startLoading(meta);
    if (!ok) return null; // ignore double click
    try {
      return await fn();
    } finally {
      stopLoading();
    }
  };

  const refreshAll = async (meta?: LoadingMeta) => {
    const res = await runSingleFlight(
      async () => {
        const out = await edgeFetch<RefreshAllResponse>(`/refresh`, { method: "GET" });
        setData(out);

        // default selections (same as your original)
        if (!divisionClientId && out.clients?.[0]?.id) setDivisionClientId(out.clients[0].id);
        if (!userClientId && out.clients?.[0]?.id) setUserClientId(out.clients[0].id);

        showToast("Lists refreshed", true);
        return out;
      },
      meta || {
        title: "Refreshing lists...",
        sub: "Fetching latest clients, divisions, users, and WhatsApp IDs.",
      }
    );
    return res;
  };

  useEffect(() => {
    // initial load with overlay
    refreshAll({
      title: "Loading dashboard...",
      sub: "Fetching initial data. Please wait.",
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // RPC helper
  const rpc = (p_action: string, p_payload: any) =>
    edgeFetch<{ ok: boolean; action: string; [k: string]: any }>(`/rpc`, {
      method: "POST",
      body: JSON.stringify({ p_action, p_payload }),
    });

  const onCreateClient = async (buttonRef?: React.RefObject<HTMLButtonElement | null>) => {
    const name = clientName.trim();
    if (!name) return showToast("Client name is required", false);

    await runSingleFlight(
      async () => {
        await rpc("create_client", { name });
        setClientName("");
        showToast("Client created", true);
        await refreshAll();
      },
      {
        title: "Creating client...",
        sub: "Please wait.",
        buttonRef,
      }
    );
  };

  const onCreateDivision = async (buttonRef?: React.RefObject<HTMLButtonElement | null>) => {
    if (!divisionClientId) return showToast("Client is required", false);
    const name = divisionName.trim();
    if (!name) return showToast("Division name is required", false);

    await runSingleFlight(
      async () => {
        await rpc("create_division", {
          client_id: divisionClientId,
          name,
          code: divisionCode.trim() || null,
          description: divisionDesc.trim() || null,
          is_active: true,
        });
        setDivisionName("");
        setDivisionCode("");
        setDivisionDesc("");
        showToast("Division created", true);
        await refreshAll();
      },
      {
        title: "Creating division...",
        sub: "Please wait.",
        buttonRef,
      }
    );
  };

  // Auth user creation + temp password handled by edge function
  const onCreateUser = async (buttonRef?: React.RefObject<HTMLButtonElement | null>) => {
    const email = userEmail.trim();
    const full_name = userFullName.trim();
    if (!email) return showToast("Email is required", false);
    if (!full_name) return showToast("Full name is required", false);
    if (!userClientId) return showToast("Client is required", false);

    await runSingleFlight(
      async () => {
        const res = await edgeFetch<{ user_id: UUID; tempPassword: string }>(`/users/create`, {
          method: "POST",
          body: JSON.stringify({
            email,
            full_name,
            phone: userPhone.trim() || null,
            // Backward compatibility for older backend handlers.
            whatsapp_number: userPhone.trim() || null,
            role: userRole,
            client_id: userClientId,
            division_id: userDivisionId || null,
            manager_id: userManagerId.trim() || null,
          }),
        });

        setTempPassword(res.tempPassword);
        showToast("User created", true);
        await refreshAll();
      },
      {
        title: "Creating user...",
        sub: "Creating auth user & profile. Please wait.",
        buttonRef,
      }
    );
  };

  const onApproveUser = async (buttonRef?: React.RefObject<HTMLButtonElement | null>) => {
    const user_id = approveUserId.trim();
    if (!user_id) return showToast("User is required", false);

    await runSingleFlight(
      async () => {
        await rpc("approve_user", { user_id });
        setApproveUserId("");
        showToast("User approved", true);
        await refreshAll();
      },
      {
        title: "Approving user...",
        sub: "Please wait.",
        buttonRef,
      }
    );
  };

  const onUpdateUserProfile = async (buttonRef?: React.RefObject<HTMLButtonElement | null>) => {
    const user_id = updateUserId.trim();
    if (!user_id) return showToast("User is required", false);

    const payload: any = { user_id };
    if (updateRole) payload.role = updateRole;
    if (updateClientId) payload.client_id = updateClientId;
    if (updateDivisionId) payload.division_id = updateDivisionId;
    // allow clearing manager explicitly by sending null when empty
    payload.manager_id = updateManagerId.trim() ? updateManagerId.trim() : null;

    // if user only selected and no changes (role/client/division empty AND manager unchanged),
    // still allow manager null update if user wants to clear it:
    const hasAny =
      Object.prototype.hasOwnProperty.call(payload, "role") ||
      Object.prototype.hasOwnProperty.call(payload, "client_id") ||
      Object.prototype.hasOwnProperty.call(payload, "division_id") ||
      Object.prototype.hasOwnProperty.call(payload, "manager_id");

    if (!hasAny) return showToast("No fields to update", false);

    await runSingleFlight(
      async () => {
        await rpc("update_user_profile", payload);
        showToast("User profile updated", true);
        await refreshAll();
      },
      {
        title: "Updating user profile...",
        sub: "Please wait.",
        buttonRef,
      }
    );
  };

  const onUpsertWhatsapp = async (buttonRef?: React.RefObject<HTMLButtonElement | null>) => {
    const user_id = waUserId.trim();
    if (!user_id) return showToast("User is required", false);

    // ✅ normalize on submit as final barrier
    const whatsapp_number = normalizeWhatsappTo62(waNumber.trim());
    if (!whatsapp_number) return showToast("WhatsApp number is required", false);

    // reflect normalized back to input
    setWaNumber(whatsapp_number);

    await runSingleFlight(
      async () => {
        await rpc("upsert_whatsapp_id", {
          user_id,
          whatsapp_number,
          notes: waNotes.trim() || null,
        });
        showToast("WhatsApp ID saved", true);
        await refreshAll();
      },
      {
        title: "Saving WhatsApp ID...",
        sub: "Please wait.",
        buttonRef,
      }
    );
  };

  // ✅ When selecting update user in combobox, mirror HTML behavior (autofill)
  const onSelectUpdateUser = (u: UserProfileRow | null) => {
    if (!u) {
      setUpdateUserId("");
      return;
    }
    setUpdateUserId(u.user_id);
    setUpdateRole(u.role || "");
    setUpdateClientId(u.client_id || "");
    setUpdateDivisionId(u.division_id || "");
    setUpdateManagerId(u.manager_id || "");
  };

  // ✅ When selecting WA user, mirror HTML (autopopulate existing WA, normalized)
  const onSelectWaUser = (u: UserProfileRow | null) => {
    if (!u) {
      setWaUserId("");
      return;
    }
    setWaUserId(u.user_id);

    const wa = whatsappByUserId.get(u.user_id);
    if (wa) {
      const raw = wa.whatsapp_number || wa.phone || "";
      setWaNumber(normalizeWhatsappTo62(raw));
      setWaNotes(wa.notes || "");
    } else {
      setWaNumber("");
      setWaNotes("");
    }
  };

  return (
    <div className="min-h-screen w-full bg-[#0b1220] text-white">
      {/* ✅ Select dropdown visibility fix (same intent as HTML mockup) */}
      <style>{`
        select.__adminSelect {
          color: #0f172a;
          background-color: #ffffff;
        }
        select.__adminSelect option {
          color: #0f172a;
          background-color: #ffffff;
        }
        select.__adminSelect:not(:focus) {
          background-color: rgba(255,255,255,0.06);
          color: white;
        }
      `}</style>

      {/* ✅ Global loading overlay */}
      <LoadingOverlay show={loading} title={loadingTitle} sub={loadingSub} />

      <div className="max-w-6xl mx-auto p-5">
        <div className="flex items-center justify-between gap-3 mb-5">
          <div>
            <div className="text-2xl font-semibold">Admin Dashboard</div>
            <div className="text-sm text-white/70">Manage clients, divisions, users, approvals, WhatsApp IDs</div>
          </div>

          <RefreshButton onRefresh={refreshAll} disabled={loading} />
        </div>

        {toast.show && (
          <div
            className={cx(
              "fixed top-4 right-4 px-4 py-3 rounded-xl text-sm z-50 bg-white/10 border",
              toast.ok ? "border-emerald-400/50" : "border-red-400/50"
            )}
          >
            {toast.message}
          </div>
        )}

        <div className="flex gap-4 border-b border-white/10 mb-6">
          {[
            { key: "clients", label: "Clients" },
            { key: "divisions", label: "Divisions" },
            { key: "users", label: "Users & Approval" },
            { key: "whatsapp", label: "WhatsApp IDs" },
          ].map((t) => (
            <button
              key={t.key}
              onClick={() => !loading && setTab(t.key as TabKey)}
              disabled={loading}
              className={cx(
                "pb-3 text-sm",
                tab === t.key ? "text-white border-b-2 border-white" : "text-white/70 hover:text-white",
                loading && "opacity-60 cursor-not-allowed"
              )}
            >
              {t.label}
            </button>
          ))}
        </div>

        {tab === "clients" && (
          <div className="grid md:grid-cols-2 gap-4">
            <Card>
              <CardTitle>Create Client</CardTitle>
              <CardDesc>
                Creates a record in <code>public.client</code>
              </CardDesc>

              <Label>Client Name</Label>
              <Input value={clientName} onChange={setClientName} placeholder="e.g. Acme Pte Ltd" disabled={loading} />

              <ActionButton onClick={onCreateClient} disabled={loading}>
                Create Client
              </ActionButton>
            </Card>

            <Card>
              <CardTitle>Client List</CardTitle>
              <CardDesc>Loaded from Supabase</CardDesc>
              <List
                items={clients}
                empty="No data"
                render={(c) => (
                  <div className="flex justify-between gap-3">
                    <div>
                      <div className="font-semibold">{c.name || "(no name)"}</div>
                      <div className="text-xs text-white/70">{c.id}</div>
                    </div>
                    <div className="text-xs text-white/70">{formatDate(c.created_at)}</div>
                  </div>
                )}
              />
            </Card>
          </div>
        )}

        {tab === "divisions" && (
          <div className="grid md:grid-cols-2 gap-4">
            <Card>
              <CardTitle>Create Division</CardTitle>
              <CardDesc>
                Creates a record in <code>public.divisions</code>
              </CardDesc>

              <Label>Client</Label>
              <Select
                value={divisionClientId}
                onChange={setDivisionClientId}
                options={clients.map((c) => ({ value: c.id, label: c.name || c.id }))}
                disabled={loading}
              />

              <Label>Division Name</Label>
              <Input value={divisionName} onChange={setDivisionName} placeholder="e.g. Sales" disabled={loading} />

              <Label>Code (optional)</Label>
              <Input value={divisionCode} onChange={setDivisionCode} placeholder="e.g. SALES" disabled={loading} />

              <Label>Description (optional)</Label>
              <Input value={divisionDesc} onChange={setDivisionDesc} placeholder="e.g. Sales division" disabled={loading} />

              <ActionButton onClick={onCreateDivision} disabled={loading}>
                Create Division
              </ActionButton>
            </Card>

            <Card>
              <CardTitle>Division List</CardTitle>
              <CardDesc>Loaded from Supabase</CardDesc>
              <List
                items={divisions}
                empty="No data"
                render={(d) => (
                  <div className="flex justify-between gap-3">
                    <div>
                      <div className="font-semibold">{d.name}</div>
                      <div className="text-xs text-white/70">{d.id}</div>
                      <div className="text-xs text-white/70">client: {d.client_id || "-"}</div>
                    </div>
                    <div className="text-xs text-white/70">{d.is_active ? "active" : "inactive"}</div>
                  </div>
                )}
              />
            </Card>
          </div>
        )}

        {tab === "users" && (
          <div className="grid md:grid-cols-2 gap-4">
            <Card>
              <CardTitle>Create Account + Temp Password</CardTitle>
              <CardDesc>Handled by Edge Function (service role) + upsert user_profiles</CardDesc>

              <Label>Email</Label>
              <Input value={userEmail} onChange={setUserEmail} placeholder="user@company.com" disabled={loading} />

              <Label>Full Name</Label>
              <Input value={userFullName} onChange={setUserFullName} placeholder="Jane Doe" disabled={loading} />

              <Label>Phone (optional)</Label>
              <Input value={userPhone} onChange={setUserPhone} placeholder="+62..., +65..." disabled={loading} />

              <Label>Client</Label>
              <Select
                value={userClientId}
                onChange={setUserClientId}
                options={clients.map((c) => ({ value: c.id, label: c.name || c.id }))}
                disabled={loading}
              />

              <Label>Division (optional)</Label>
              <Select
                value={userDivisionId}
                onChange={setUserDivisionId}
                options={[{ value: "", label: "(none)" }, ...divisionOptions]}
                disabled={loading}
              />

              <Label>Role</Label>
              <Select
                value={userRole}
                onChange={setUserRole}
                options={[
                  { value: "account_manager", label: "account_manager" },
                  { value: "manager", label: "manager" },
                  { value: "head", label: "head" },
                  { value: "admin", label: "admin" },
                ]}
                disabled={loading}
              />

              <Label>Manager User ID (optional)</Label>
              <Input
                value={userManagerId}
                onChange={setUserManagerId}
                placeholder="uuid of manager user_profiles.user_id"
                disabled={loading}
              />

              <ActionButton onClick={onCreateUser} disabled={loading}>
                Create User + Temp Password
              </ActionButton>

              {tempPassword && (
                <div className="mt-4 p-3 rounded-xl bg-white/10 border border-white/10 text-sm">
                  <div className="font-semibold mb-1">Temporary Password</div>
                  <div className="text-white/70">Give this to user to login the first time:</div>
                  <div className="mt-2 text-lg font-mono">{tempPassword}</div>
                </div>
              )}
            </Card>

            <Card>
              <CardTitle>Approve User</CardTitle>
              <CardDesc>
                Sets <code>user_profiles.user_approved = true</code>
              </CardDesc>

              <Label>User (Pending only)</Label>
              <Combobox<UserProfileRow>
                disabled={loading}
                placeholder="Search pending user by name/email..."
                items={pendingUsers}
                getLabel={(u) => u.full_name || u.email || u.user_id}
                getSubLabel={(u) => `${u.email || "-"} • role: ${u.role || "-"} • user_id: ${u.user_id}`}
                getValue={(u) => u.user_id}
                onSelect={(u) => setApproveUserId(u?.user_id || "")}
                onClear={() => setApproveUserId("")}
              />

              <ActionButton onClick={onApproveUser} disabled={loading}>
                Approve
              </ActionButton>

              <hr className="my-5 opacity-20" />

              <div className="font-semibold mb-2">Update User Profile</div>
              <div className="text-sm text-white/70 mb-4">Update role, division, client, manager</div>

              <Label>User</Label>
              <Combobox<UserProfileRow>
                disabled={loading}
                placeholder="Search user by name/email..."
                items={users}
                getLabel={(u) => u.full_name || u.email || u.user_id}
                getSubLabel={(u) => `${u.email || "-"} • role: ${u.role || "-"} • user_id: ${u.user_id}`}
                getValue={(u) => u.user_id}
                onSelect={(u) => onSelectUpdateUser(u)}
                onClear={() => onSelectUpdateUser(null)}
              />

              <Label>Role</Label>
              <Select
                value={updateRole}
                onChange={setUpdateRole}
                options={[
                  { value: "", label: "(no change)" },
                  { value: "account_manager", label: "account_manager" },
                  { value: "manager", label: "manager" },
                  { value: "head", label: "head" },
                  { value: "admin", label: "admin" },
                ]}
                disabled={loading}
              />

              <Label>Client</Label>
              <Select
                value={updateClientId}
                onChange={setUpdateClientId}
                options={[{ value: "", label: "(no change)" }, ...clients.map((c) => ({ value: c.id, label: c.name || c.id }))]}
                disabled={loading}
              />

              <Label>Division</Label>
              <Select
                value={updateDivisionId}
                onChange={setUpdateDivisionId}
                options={[{ value: "", label: "(no change)" }, ...divisionOptions]}
                disabled={loading}
              />

              <Label>Manager User</Label>
              <Combobox<UserProfileRow>
                disabled={loading}
                placeholder="Search manager/head..."
                items={managerHeadUsers}
                getLabel={(u) => u.full_name || u.email || u.user_id}
                getSubLabel={(u) => `${u.email || "-"} • role: ${u.role || "-"} • user_id: ${u.user_id}`}
                getValue={(u) => u.user_id}
                onSelect={(u) => setUpdateManagerId(u?.user_id || "")}
                onClear={() => setUpdateManagerId("")}
                // show selected text if updateManagerId already exists:
                selectedId={updateManagerId || undefined}
              />

              <ActionButton onClick={onUpdateUserProfile} disabled={loading}>
                Update User Profile
              </ActionButton>

              <div className="mt-6">
                <div className="font-semibold mb-2">Recent Users</div>
                <div className="text-sm text-white/70 mb-3">Loaded from Supabase</div>

                <List
                  items={users}
                  empty="No data"
                  render={(u) => (
                    <div className="flex justify-between gap-3">
                      <div>
                        <div className="font-semibold">{u.full_name}</div>
                        <div className="text-xs text-white/70">{u.email || "-"}</div>
                        <div className="text-xs text-white/70">user_id: {u.user_id}</div>
                        <div className="text-xs text-white/70">
                          role: {u.role} | approved: {u.user_approved ? "yes" : "no"}
                        </div>
                        <div className="text-xs text-white/70">
                          client: {u.client_id || "-"} | division: {u.division_id || "-"}
                        </div>
                        <div className="text-xs text-white/70">manager: {u.manager_id || "-"}</div>
                      </div>
                      <div className="text-xs text-white/70">{formatDate(u.created_at)}</div>
                    </div>
                  )}
                />
              </div>
            </Card>
          </div>
        )}

        {tab === "whatsapp" && (
          <div className="grid md:grid-cols-2 gap-4">
            <Card>
              <CardTitle>Create / Update WhatsApp Identification</CardTitle>
              <CardDesc>
                Calls <code>upsert_whatsapp_id</code> action inside <code>admin_upsert_entities</code>
              </CardDesc>

              <Label>User</Label>
              <Combobox<UserProfileRow>
                disabled={loading}
                placeholder="Search user by name/email..."
                items={users}
                getLabel={(u) => u.full_name || u.email || u.user_id}
                getSubLabel={(u) => `${u.email || "-"} • role: ${u.role || "-"} • user_id: ${u.user_id}`}
                getValue={(u) => u.user_id}
                onSelect={(u) => onSelectWaUser(u)}
                onClear={() => onSelectWaUser(null)}
              />

              <Label>WhatsApp Number</Label>
              <Input
                value={waNumber}
                onChange={(v) => setWaNumber(normalizeWhatsappTo62(v))}
                onBlur={() => setWaNumber((v) => normalizeWhatsappTo62(v))}
                placeholder="62xxxxxxxx"
                disabled={loading}
              />

              <Label>Notes (optional)</Label>
              <Input value={waNotes} onChange={setWaNotes} placeholder="e.g. primary" disabled={loading} />

              <ActionButton onClick={onUpsertWhatsapp} disabled={loading}>
                Save WhatsApp ID
              </ActionButton>
            </Card>

            <Card>
              <CardTitle>WhatsApp IDs</CardTitle>
              <CardDesc>Loaded from Supabase</CardDesc>

              <List
                items={whatsappIds}
                empty="No data"
                render={(w) => (
                  <div className="flex justify-between gap-3">
                    <div>
                      <div className="font-semibold">{w.whatsapp_number || w.phone || "-"}</div>
                      <div className="text-xs text-white/70">user_id: {w.user_id}</div>
                      <div className="text-xs text-white/70">{w.notes || ""}</div>
                    </div>
                    <div className="text-xs text-white/70">{formatDate(w.created_at)}</div>
                  </div>
                )}
              />
            </Card>
          </div>
        )}
      </div>
    </div>
  );
}

// ------------------------------
// UI primitives (self-contained)
// ------------------------------
function Card({ children }: { children: React.ReactNode }) {
  return (
    <div className="p-4 rounded-2xl bg-white/10 border border-white/10">
      <div className="space-y-3">{children}</div>
    </div>
  );
}

function CardTitle({ children }: { children: React.ReactNode }) {
  return <div className="font-semibold">{children}</div>;
}

function CardDesc({ children }: { children: React.ReactNode }) {
  return <div className="text-sm text-white/70">{children}</div>;
}

function Label({ children }: { children: React.ReactNode }) {
  return <label className="text-sm text-white/70">{children}</label>;
}

function Input({
  value,
  onChange,
  onBlur,
  placeholder,
  disabled,
}: {
  value: string;
  onChange: (v: string) => void;
  onBlur?: () => void;
  placeholder?: string;
  disabled?: boolean;
}) {
  return (
    <input
      value={value}
      onChange={(e) => onChange(e.target.value)}
      onBlur={onBlur}
      placeholder={placeholder}
      disabled={disabled}
      className={cx(
        "w-full mt-1 px-3 py-2 rounded-lg bg-white/10 border border-white/15 outline-none focus:border-white/30",
        disabled && "opacity-60 cursor-not-allowed"
      )}
    />
  );
}

function Select({
  value,
  onChange,
  options,
  disabled,
}: {
  value: string;
  onChange: (v: string) => void;
  options: Array<{ value: string; label: string }>;
  disabled?: boolean;
}) {
  return (
    <select
      value={value}
      onChange={(e) => onChange(e.target.value)}
      disabled={disabled}
      className={cx(
        "__adminSelect w-full mt-1 px-3 py-2 rounded-lg bg-white/10 border border-white/15 outline-none focus:border-white/30",
        disabled && "opacity-60 cursor-not-allowed"
      )}
    >
      {options.map((o) => (
        <option key={`${o.value}-${o.label}`} value={o.value}>
          {o.label}
        </option>
      ))}
    </select>
  );
}

// ✅ Button that passes its ref to handlers so we can swap innerHTML like HTML mockup
function ActionButton({
  children,
  onClick,
  disabled,
}: {
  children: React.ReactNode;
  onClick: (buttonRef: React.RefObject<HTMLButtonElement | null>) => void;
  disabled?: boolean;
}) {
  const ref = useRef<HTMLButtonElement | null>(null);
  return (
    <button
      ref={ref}
      onClick={() => onClick(ref)}
      disabled={disabled}
      className={cx(
        "w-full px-3 py-2 rounded-lg bg-white/10 border border-white/15 hover:bg-white/15 transition",
        disabled && "opacity-70 cursor-not-allowed"
      )}
    >
      {children}
    </button>
  );
}

// ✅ Refresh button (same spinner behavior)
function RefreshButton({ onRefresh, disabled }: { onRefresh: (meta?: any) => void; disabled?: boolean }) {
  const ref = useRef<HTMLButtonElement | null>(null);
  return (
    <button
      ref={ref}
      onClick={() =>
        onRefresh({
          title: "Refreshing lists...",
          sub: "Fetching latest clients, divisions, users, and WhatsApp IDs.",
          buttonRef: ref,
        })
      }
      disabled={disabled}
      className={cx(
        "px-3 py-2 rounded-lg text-sm bg-white/10 border border-white/15 hover:bg-white/15 transition",
        disabled && "opacity-70 cursor-not-allowed"
      )}
    >
      Refresh Lists
    </button>
  );
}

function List<T>({
  items,
  empty,
  render,
}: {
  items: T[];
  empty: string;
  render: (item: T, idx: number) => React.ReactNode;
}) {
  if (!items || items.length === 0) return <div className="text-sm text-white/70">{empty}</div>;
  return (
    <div className="space-y-2 text-sm">
      {items.map((it, idx) => (
        <div key={idx} className="p-3 rounded-xl bg-white/10 border border-white/10">
          {render(it, idx)}
        </div>
      ))}
    </div>
  );
}

// ------------------------------
// ✅ Loading Overlay (matches HTML intent)
// ------------------------------
function LoadingOverlay({ show, title, sub }: { show: boolean; title: string; sub: string }) {
  return (
    <div
      className={cx(
        "fixed inset-0 z-[9999] items-center justify-center bg-[#0b1220]/55 backdrop-blur-[2px]",
        show ? "flex" : "hidden"
      )}
      aria-hidden={!show}
    >
      <div className="w-[min(420px,calc(100%-32px))] p-4 rounded-2xl bg-white/10 border border-white/15 shadow-2xl">
        <div className="flex items-center gap-3">
          <span className="inline-block h-4 w-4 rounded-full border-2 border-white/35 border-t-white/95 animate-spin" />
          <div>
            <div className="font-semibold">{title}</div>
            <div className="text-sm text-white/70">{sub}</div>
          </div>
        </div>
      </div>
    </div>
  );
}

// ------------------------------
// ✅ Searchable Combobox (matches HTML mockup behavior)
// ------------------------------
function Combobox<T>({
  items,
  placeholder = "Search...",
  getLabel,
  getSubLabel,
  getValue,
  onSelect,
  onClear,
  disabled,
  selectedId,
}: {
  items: T[];
  placeholder?: string;
  getLabel: (it: T) => string;
  getSubLabel?: (it: T) => string;
  getValue: (it: T) => string;
  onSelect: (it: T | null) => void;
  onClear: () => void;
  disabled?: boolean;
  selectedId?: string;
}) {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");
  const [selected, setSelected] = useState<T | null>(null);
  const wrapRef = useRef<HTMLDivElement | null>(null);

  const filtered = useMemo(() => {
    const query = (q || "").trim().toLowerCase();
    if (!query) return items.slice(0, 200);
    const subFn = getSubLabel || (() => "");
    return items
      .filter((it) => {
        const a = (getLabel(it) || "").toLowerCase();
        const b = (subFn(it) || "").toLowerCase();
        return a.includes(query) || b.includes(query);
      })
      .slice(0, 200);
  }, [items, q, getLabel, getSubLabel]);

  // keep selected in sync if parent provides selectedId
  useEffect(() => {
    if (!selectedId) return;
    const it = items.find((x) => String(getValue(x)) === String(selectedId)) || null;
    if (it) {
      setSelected(it);
      setQ(getLabel(it) || "");
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedId, items]);

  useEffect(() => {
    const onDoc = (e: MouseEvent) => {
      const el = wrapRef.current;
      if (!el) return;
      if (el.contains(e.target as any)) return;
      setOpen(false);
    };
    document.addEventListener("mousedown", onDoc);
    return () => document.removeEventListener("mousedown", onDoc);
  }, []);

  const subFn = getSubLabel || (() => "");

  const choose = (it: T) => {
    setSelected(it);
    setQ(getLabel(it) || "");
    setOpen(false);
    onSelect(it);
  };

  const clear = () => {
    setSelected(null);
    setQ("");
    setOpen(false);
    onClear();
    onSelect(null);
  };

  return (
    <div ref={wrapRef} className="relative">
      <input
        value={q}
        onChange={(e) => {
          setQ(e.target.value);
          if (!disabled) setOpen(true);
        }}
        onFocus={() => !disabled && setOpen(true)}
        onKeyDown={(e) => {
          if (disabled) return;
          if (e.key === "Escape") setOpen(false);
          if (e.key === "Backspace" && q === "") clear();
        }}
        placeholder={placeholder}
        disabled={disabled}
        autoComplete="off"
        className={cx(
          "w-full mt-1 mb-3 px-3 py-2 rounded-lg bg-white/10 border border-white/15 outline-none focus:border-white/30 text-white",
          disabled && "opacity-60 cursor-not-allowed"
        )}
      />

      {open && !disabled && (
        <div className="absolute top-[calc(100%+6px)] left-0 right-0 z-50 bg-white border border-slate-900/20 rounded-xl max-h-60 overflow-auto shadow-2xl">
          {filtered.length === 0 ? (
            <div className="px-3 py-2 text-slate-700/70">No results</div>
          ) : (
            filtered.map((it) => {
              const id = getValue(it);
              const label = getLabel(it);
              const sub = subFn(it);
              return (
                <div
                  key={id}
                  className="px-3 py-2 cursor-pointer text-slate-900 bg-white hover:bg-slate-900/5"
                  onMouseDown={(e) => {
                    e.preventDefault(); // prevent blur before click
                    choose(it);
                  }}
                >
                  <div className="font-semibold">{label}</div>
                  {sub ? <div className="text-xs text-slate-700/70 mt-0.5">{sub}</div> : null}
                </div>
              );
            })
          )}
        </div>
      )}

      {/* small clear hint if selected */}
      {!!selected && !disabled && (
        <button
          type="button"
          onClick={clear}
          className="absolute right-2 top-[14px] text-xs text-white/60 hover:text-white"
          title="Clear"
        >
          ✕
        </button>
      )}
    </div>
  );
}
