// supabase/functions/createOpportunity/index.ts
import { serve } from "https://deno.land/std/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

serve(async (req)=>{
  try {
    const body = await req.json();
    console.log("Body received:", body);
    const supabase = createClient(Deno.env.get("SUPABASE_URL"), Deno.env.get("SUPABASE_SERVICE_ROLE_KEY"));
    const { data, error } = await supabase.from("opportunities").insert([
      {
        name: body.name,
        description: body.description ?? null,
        product: body.product ?? null,
        amount: body.amount ?? null,
        currency: body.currency,
        probability: 10,
        expected_close_date: body.expected_close_date ?? null,
        customer_id: body.customer_id,
        end_user_id: body.end_user_id ?? body.customer_id,
        end_user_mode: body.end_user_mode ? null : "same_as_customer",
        pipeline_id: body.pipeline_id,
        stage_id: body.stage_id,
        status: "open",
        created_by: body.created_by,
        owner_id: body.owner_id
      }
    ]).select().single();
    if (error) {
      console.error("Supabase insert error:", error);
      throw error;
    }
    return new Response(JSON.stringify({
      success: true,
      data
    }), {
      headers: {
        "Content-Type": "application/json"
      }
    });
  } catch (err) {
    console.error("Function error:", err);
    return new Response(JSON.stringify({
      error: err.message
    }), {
      status: 400
    });
  }
});
