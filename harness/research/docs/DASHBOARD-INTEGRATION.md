# Future integration with Avril Dashboard

Reviewed against main tree 83a0b15a1d67c986a18579cede0b2eae5c3a7bf6 on 2026-12-08. No Dashboard code changes are included.

## Architecture and ownership

Dashboard owns identity, conversation, model inference, tools, mission budgets, permissions, approvals, queues, checkpoints, data and artifact persistence. Research Harness owns deterministic phase validation, domain policy and evidence-linked results. No separate agent loop, MCP server, direct web fetching, Convex client, token ledger or second data store.

The agent first gathers actual sources using authorized `list_extensions`, `list_extension_tools`, `invoke_extension` (search/fetch), then references completed host results in a research activity. Do not enqueue an extension and wait for it inside the same worker adapter; that risks deadlock. The host's existing inference loop and delegated runs are the intended place for research and critique.

## Host contract

The worker calls `executeActivity(key, input, ctx)` or `ACTIVITY_ADAPTERS[key](input, ctx)`. Input is the structured phase output from the agent; examples in examples/scenario.mjs. Context is server-derived:

| Field | Meaning |
|---|---|
| organizationId, sessionId, missionId, activityId | Required trusted server scope |
| signal | Optional AbortSignal (cooperative cancellation) |
| loadArtifact(activityId, scope) | Returns a previous completed research result's artifact, after checking scope, ownership, status and permissions |
| loadSource(sourceRef, scope) | Returns a completed authorized fetch/document result, scoped to the mission; no networking in resolver |
| customProfile | Required only for custom planning; server-resolved, authorized and organization-scoped configuration (see below) |
| allowSynthetic | Tests only; never set in a customer mission |

Source resolver output: { scope: { organizationId, sessionId, missionId }, sourceRef, status: 'completed', origin: 'retrieved' | 'manual' | 'synthetic', url, title, organization, accessedAt, text }. The resolver must obtain these from actual authorized host records, never from agent-provided source content; origin 'retrieved' requires actual retrieval of document text, not search result snippets or generated summaries. For imported documents use 'manual'. Unavailable or unauthorized record must reject or return undefined. Ensure no private data leaks in errors. Authoritative metadata and source permissions remain host responsibilities.

Output: { kind: 'research', summary: { researchId, stage, profile, evidenceMode, sources, claims, requiresHumanReview, executionAuthorized }, items: [], artifact }. The artifact carries scope, version, stage, predecessor ID/digest, entire normalized chain state and digest. Store it using existing scoped activity result storage (or a host-owned artifact store). Cap 450 KB, inputs 150 KB; host may enforce stricter limits. Only completed scoped activity results can be read by resolver. Digest detects accidental modification, not adversarial forgery; trusted storage is required. Never trust inline artifacts supplied by client/LLM. Host should preserve full retrieved source and its reference. Scope is per mission; cross-mission reuse requires an explicit authorized import/revalidation policy, not bypass.

Errors: map ResearchBlocked to Dashboard AdapterBlockedError so the worker reports blocked rather than completed; unexpected host/internal errors become failed. Do not silently fall back to fixtures. Mission authorization and token/cost limits must be enforced by Dashboard before enqueue and each execution; this package only verifies scope and structural gates. No external effects.

## Organization custom profile (v0.2)

The UI should display the built-in profiles from the manifest and allow authorized organization members to create or edit a custom profile. Store custom profiles in Dashboard's tenant-scoped persistence, not in the package or prompt. The backend must resolve the selected ID/version and check organization membership, access and mission authorization before calling the plan adapter. Do not accept an inline custom configuration or scope from the model. The adapter receives `input.profile = 'custom'` and, only from trusted server context:

```json
{
  "organizationId": "org-example",
  "profileId": "growth-research",
  "version": 1,
  "label": "Growth research",
  "checks": [{"key": "qualified_demand", "description": "Assess demonstrated demand from the target segment."}],
  "questions": ["Which segments show credible demand?"],
  "preferredSources": ["Public customer interviews", "Authorized signup analytics"],
  "criteria": ["Evidence of qualified interest"],
  "restrictions": ["No outreach or personal data collection without separate authorization"],
  "deliverables": ["Evidence-linked comparison and pilot recommendation"]
}
```

All fields are required; questions, criteria, deliverables and checks need at least one item. Other lists can be empty. Up to 20 items per list, 500 characters per list item or check description, 64 per lower-snake-case check key, 200 per ID/label, and a positive safe-integer version. Check keys must be distinct and cannot shadow built-in custom baseline checks or object prototype names.

The plan artifact snapshots this normalized configuration, adds its questions and criteria to the mission plan, and retains its restrictions alongside mission constraints. Analysis requires the four General checks plus every additional custom check. Subsequent phases use that snapshot, even if a profile is edited or deleted. Preferred sources and deliverable descriptions guide the agent; they do not grant permissions, trigger external actions or independently verify deliverable quality. The host must enforce actual access and restrictions. Provide the snapshot and check descriptions to the specialist when preparing later phase inputs. Existing profiles and artifact version 1 are unchanged. Dashboard UI/storage and custom-profile selection are still pending integration.

## Integration checklist (not performed)

1. Add research to HARNESS_TYPES, ACTIVITY_KEYS, HARNESS_CATALOG in convex/lib/harnessActivities.ts, normalizeActivityInput in src/lib/harnessInput.ts and set requiresMission for all phases. Expose structured JSON inputs with bounds.
2. Add canonical research contract in convex/lib/harnessContracts.ts using manifest.json as source; capabilities actual status, no claimed connectivity before wiring. Add persona in src/modules/agents/agentPersonas.ts and include AGENTS guidance, active team, readinessServer, UI library/icons and replace hardcoded four-arnes counts. Audit all role/type unions and validations.
3. Pin this dependency to a reviewed commit; register activity functions in script/harness-activity-adapters.mjs. Adapt existing worker context with scope-safe resolvers and error mapping; never pass its server secret into prompts or artifacts.
4. Grant research agent only permitted capabilities and data collections per organization. Reuse agentMission, approvals, existing checkpoints and trace IDs. Use source/claim/recommendation collections only if authorized and necessary; the initial run can use existing artifact storage.
5. Test in dev: activate research from UI; mission assignment; real search + fetch; all five phases; result IDs; honest blocking when missing permissions/source; two separate organizations cannot read each other's artifacts. Test cancellation, authorization, budgets, retry behavior, existing four arneses regressions. Keep auto-retry disabled until assessed.
6. Human reviews recommendation separately. No production deployment without its own validation.

For custom profiles add a workspace-scoped authorized configuration editor and resolver; for built-ins use the manifest directly. Validate all new profile keys in the plan tool schema and ensure the agent can see the relevant domain checks before analysis.

Native registration is necessary: main currently enumerates four native harness types. Merely registering a generic agent or an MCP extension will not grant research scoped activity tools. An external seat is a different integration pattern and not required for this V0.1.

## First live mission (proposed, not executed)

Brahma/DeFi Lab: evaluate infrastructure operator opportunities (RootRouter, relayers, liquidity routing, solvers). Determine realized fees vs gas/compute/inventory/capital costs, eligibility, demand, risks and operational burden using verifiable evidence. Compare alternatives and status quo. No deposits, signing, trades or deployment.
