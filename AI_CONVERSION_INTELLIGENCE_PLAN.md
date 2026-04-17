# AI Conversion Intelligence Gap Closure Plan

Date: 2026-03-04  
Owner: Product + Engineering

## 1) Goal

Upgrade this CRM from pipeline reporting to a true B2B conversion-intelligence system that delivers:

- Real stage-to-stage conversion analytics
- Bottleneck detection
- Deal quality scoring
- Close probability prediction
- Actionable recommendations for reps and managers

## 2) Main Gaps To Close

1. Stage conversion is mostly static/default-probability based, not transition-data based.
2. Bottleneck detection is not implemented.
3. Cycle-time metrics are incomplete/placeholders.
4. AI insights and forecasting UI contains placeholder/empty datasets.
5. Stage transition history is not fully modeled for analytics use.
6. Per-deal predictive close probability is not model-driven yet.
7. Feature flags keep advanced analytics/forecasting disabled.

## 3) Target Architecture

## 3.1 Data Layer (Supabase)

Create or finalize these analytics foundations:

- `opportunity_stage_history`
  - `id`, `opportunity_id`, `from_stage_id`, `to_stage_id`, `changed_at`, `changed_by`, `change_source`, `notes`
- `opportunity_ai_scores`
  - `opportunity_id`, `quality_score`, `close_probability`, `risk_level`, `top_factors jsonb`, `recommendations jsonb`, `model_version`, `scored_at`
- `stage_conversion_snapshots` (daily/weekly snapshot table or materialized view)
  - `snapshot_date`, `from_stage_id`, `to_stage_id`, `entered_count`, `converted_count`, `conversion_rate`
- `pipeline_bottlenecks` (view or computed output)
  - `scope_key`, `from_stage_id`, `to_stage_id`, `conversion_rate`, `drop_off_rate`, `rank`

Add indexes:

- `opportunity_stage_history(opportunity_id, changed_at desc)`
- `opportunity_stage_history(to_stage_id, changed_at desc)`
- `opportunity_ai_scores(opportunity_id, scored_at desc)`
- Date-partition strategy if history grows fast

## 3.2 Write Path and Automation

Implement stage transition recording as system behavior, not UI-only logic:

- DB trigger or RPC-driven transition API:
  - On stage change in `opportunities`, append to `opportunity_stage_history`
  - Update `opportunities.stage_entered_at`
  - Update/upsert `opportunity_stage_metrics` (`days_in_stage`, `is_overdue`)
- Backfill migration:
  - Generate initial history rows for existing opportunities from known current stage + created date

## 3.3 Intelligence Layer

Phase model strategy:

- Phase A (deterministic baseline):
  - Transition-matrix based conversion rates by scope (team/rep/period)
  - Close probability from historical stage progression + recency + inactivity + amount + SLA violations
  - Rule-based recommendations from bottlenecks and deal hygiene
- Phase B (optional model/LLM augmentation):
  - Add explanation text and recommendation ranking
  - Keep deterministic output as fallback

Expose via RPC/Edge Functions:

- `get_stage_conversion_metrics(p_scope, p_start, p_end)`
- `get_pipeline_bottlenecks(p_scope, p_start, p_end)`
- `get_opportunity_predictions(p_scope, p_start, p_end)`
- `refresh_ai_scores(p_scope)` (scheduled/batch)

## 4) Frontend Implementation Plan

## 4.1 Replace Placeholder Analytics

Update pages/components to consume real datasets:

- `src/pages/PipelineAnalytics.tsx`
  - Replace `stage.default_probability * 100` with actual transition conversion
  - Replace static forecast tiles with prediction outputs
  - Implement real `avgTimeInStage` and `avgCycleTime`
- `src/pages/ManagerInsights.tsx`
  - Populate funnel, velocity, and win-rate charts from RPC
  - Remove "No Data Available" placeholders
- `src/pages/ManagerForecasting.tsx`
  - Replace slider-only what-if with model-backed scenarios and confidence bands
- `src/components/advanced/AIForecastingEngine.tsx`
  - Wire to backend data or remove if overlapping with manager forecasting page
- `src/components/advanced/PipelineHealthScoring.tsx`
  - Replace empty arrays with real health metrics and recommendation feed

## 4.2 New Hooks and Data Contracts

Add hooks:

- `src/hooks/useConversionIntelligence.ts`
- `src/hooks/usePipelineBottlenecks.ts`
- `src/hooks/useOpportunityPredictions.ts`

Use typed DTOs generated from Supabase function outputs and keep one normalization layer in hooks.

## 4.3 Feature Flag Rollout

In `src/config/features.ts`:

- Enable flags progressively by environment:
  - Dev: all enabled
  - Staging: analytics + bottlenecks
  - Production: phased by tenant/team

## 5) Migration and Delivery Phases

## Phase 0: Foundation (Week 1)

- Add stage history table/migrations/indexes
- Implement write-path trigger/RPC for stage changes
- Backfill historical stage transitions
- Validate RLS for new tables/views

Definition of done:

- Every stage move creates a history row
- Existing data has usable history baseline

## Phase 1: Real Conversion Analytics (Week 2)

- Build conversion and cycle-time RPCs/views
- Wire `PipelineAnalytics` to real conversion outputs
- Add bottleneck ranking endpoint and UI section

Definition of done:

- Stage-to-stage conversion visible for selected period/scope
- Bottleneck stage is identified and ranked

## Phase 2: Predictive Scoring (Week 3)

- Implement baseline scoring engine and batch refresh
- Store outputs in `opportunity_ai_scores`
- Show per-deal close probability and confidence in manager views

Definition of done:

- Active deals have non-null score/probability
- Forecast view uses predicted values, not static multipliers

## Phase 3: Recommendations (Week 4)

- Add recommendation generator (rule-based first)
- Surface team-level and rep-level suggested actions
- Attach top factors for explainability

Definition of done:

- Each at-risk deal shows actionable recommendations
- Manager view shows prioritized coaching/action list

## Phase 4: Hardening and Rollout (Week 5)

- Performance tuning (indexes, query plans, caching)
- Automated tests + monitoring dashboards
- Enable feature flags for pilot tenants, then full rollout

Definition of done:

- p95 analytics query latency acceptable
- No critical errors in pilot window

## 6) Testing Strategy

- SQL tests:
  - Stage transition writes history correctly
  - Conversion calculations correct for known fixtures
  - Bottleneck ranking deterministic
- Integration tests:
  - RPC contracts and RLS behavior
  - Backfill job correctness
- Frontend tests:
  - Hooks parse and render API payloads
  - Charts and KPI cards render non-placeholder data
- E2E:
  - Move opportunity across stages -> analytics updates -> manager insights reflect changes

## 7) Observability and Ops

- Add job logs for score refresh and conversion snapshot generation
- Add alerting for:
  - Failed scoring runs
  - Stale snapshot data
  - RPC error rate
- Add dashboard KPIs:
  - History capture rate
  - Prediction coverage rate
  - Forecast error (actual vs predicted)

## 8) Security and Governance

- Apply RLS to new tables/views by tenant/entity/team scope
- Restrict score refresh functions to service role or admin role
- Audit writes to recommendation and score tables
- If LLM is used:
  - Log token usage and cost
  - Store prompt/response metadata safely (no sensitive raw PII in prompts)

## 9) Success Metrics

Product-level:

- Stage-level conversion visibility available for all core stages
- Bottleneck detection accuracy validated by managers
- Forecast error reduced versus current baseline
- Close-rate improvement in pilot teams

Engineering-level:

- 100 percent stage-transition capture
- 95 percent active-deal scoring coverage
- Stable performance under production volume

## 10) Immediate Implementation Backlog

1. Create migration for `opportunity_stage_history` and indexes.
2. Add transition write trigger or transaction-safe RPC for stage updates.
3. Implement conversion metrics RPC and bottleneck RPC.
4. Replace placeholder logic in `PipelineAnalytics` and `ManagerInsights`.
5. Add `opportunity_ai_scores` table + batch scoring function.
6. Wire `ManagerForecasting` to model outputs.
7. Turn on feature flags in dev and add regression tests.
