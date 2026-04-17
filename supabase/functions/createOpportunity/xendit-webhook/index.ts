import { serve } from "https://deno.land/std@0.192.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SUPABASE_SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;

serve(async (req) => {
  try {
    const payload = await req.json();

    // Only handle PAID invoices
    if (payload.status !== "PAID") {
      return new Response("Ignored", { status: 200 });
    }

    const invoiceId = payload.external_id;
    if (!invoiceId) {
      return new Response("Invalid payload", { status: 400 });
    }

    const supabase = createClient(
      SUPABASE_URL,
      SUPABASE_SERVICE_ROLE_KEY
    );

    // Load invoice + item
    const { data: invoice } = await supabase
      .from("invoices")
      .select("id, client_id, status")
      .eq("id", invoiceId)
      .single();

    if (!invoice || invoice.status === "PAID") {
      return new Response("Already processed", { status: 200 });
    }

    const { data: item } = await supabase
      .from("invoice_items")
      .select("product_id, products(code, category)")
      .eq("invoice_id", invoiceId)
      .single();

    if (!item) throw new Error("Invoice item missing");

    // Mark invoice paid
    await supabase
      .from("invoices")
      .update({ status: "PAID", paid_at: new Date().toISOString() })
      .eq("id", invoiceId);

    // Apply purchase
    if (item.products.category === "DEFAULT_SUBSCRIPTION") {
      await supabase.rpc("apply_default_subscription_purchase", {
        client_id_in: invoice.client_id,
        product_code_in: item.products.code,
        invoice_id_in: invoiceId,
      });
    }

    if (item.products.category === "AI_TOPUP") {
      await supabase.rpc("apply_ai_topup_purchase", {
        client_id_in: invoice.client_id,
        product_code_in: item.products.code,
        invoice_id_in: invoiceId,
      });
    }

    return new Response("OK", { status: 200 });
  } catch (err) {
    console.error(err);
    return new Response("Webhook error", { status: 500 });
  }
});
