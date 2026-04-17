import { serve } from "https://deno.land/std@0.192.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SUPABASE_SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const XENDIT_SECRET_KEY = Deno.env.get("XENDIT_SECRET_KEY")!;

serve(async (req) => {
  try {
    // 1️⃣ Verify auth
    const authHeader = req.headers.get("Authorization");
    if (!authHeader) {
      return new Response("Unauthorized", { status: 401 });
    }

    const supabase = createClient(
      SUPABASE_URL,
      SUPABASE_SERVICE_ROLE_KEY,
      {
        global: {
          headers: { Authorization: authHeader },
        },
      }
    );

    const {
      data: { user },
      error: authError,
    } = await supabase.auth.getUser();

    if (authError || !user) {
      return new Response("Unauthorized", { status: 401 });
    }

    // 2️⃣ Parse request
    const { product_code } = await req.json();
    if (!product_code) {
      return new Response("Missing product_code", { status: 400 });
    }

    // 3️⃣ Resolve client_id securely
    const { data: profile, error: profileError } = await supabase
      .from("user_profiles")
      .select("client_id")
      .eq("user_id", user.id)
      .single();

    if (profileError || !profile?.client_id) {
      return new Response("Client not linked", { status: 400 });
    }

    const clientId = profile.client_id;

    // 4️⃣ Load product from DB (price source of truth)
    const { data: product, error: productError } = await supabase
      .from("products")
      .select("id, price_idr, category, name")
      .eq("code", product_code)
      .eq("is_active", true)
      .single();

    if (productError || !product) {
      return new Response("Invalid product", { status: 400 });
    }

    // 5️⃣ Create invoice (DB)
    const { data: invoice, error: invoiceError } = await supabase
      .from("invoices")
      .insert({
        client_id: clientId,
        status: "ISSUED",
        subtotal_idr: product.price_idr,
        total_idr: product.price_idr,
      })
      .select()
      .single();

    if (invoiceError) throw invoiceError;

    await supabase.from("invoice_items").insert({
      invoice_id: invoice.id,
      product_id: product.id,
      qty: 1,
      unit_price_idr: product.price_idr,
    });

    // 6️⃣ Create Xendit invoice
    const xenditRes = await fetch("https://api.xendit.co/v2/invoices", {
      method: "POST",
      headers: {
        Authorization:
          "Basic " + btoa(XENDIT_SECRET_KEY + ":"),
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        external_id: invoice.id,
        amount: product.price_idr,
        currency: "IDR",
        description: product.name,
        customer: {
          id: clientId,
        },
        success_redirect_url: `${req.headers.get("origin")}/subscription?status=success`,
        failure_redirect_url: `${req.headers.get("origin")}/subscription?status=failed`,
      }),
    });

    const xenditJson = await xenditRes.json();
    if (!xenditJson.invoice_url) {
      throw new Error("Xendit invoice failed");
    }

    return new Response(
      JSON.stringify({
        invoice_id: invoice.id,
        invoice_url: xenditJson.invoice_url,
      }),
      { headers: { "Content-Type": "application/json" } }
    );
  } catch (err) {
    console.error(err);
    return new Response("Internal error", { status: 500 });
  }
});
