// Profiles add domain questions, not a second runtime or permission set.
const definitions = {
  "general": {
    "checks": [
      "alternatives",
      "failure_modes",
      "migration",
      "evidence_gaps"
    ]
  },
  "defi": {
    "checks": [
      "net_economics",
      "capital_requirements",
      "protocol_permissions",
      "security_and_liquidity",
      "operational_costs"
    ],
    "notes": "Separate realized revenue from projections; record chain, protocol version, fees, gas, inventory and exposure. Read-only; no transaction signing."
  },
  "quantitative": {
    "checks": [
      "data_provenance",
      "lookahead_bias",
      "out_of_sample",
      "fees_slippage_funding",
      "drawdown_and_uncertainty"
    ],
    "notes": "Separate backtest, paper and live data; record sample size, time range, assumptions and reproducibility. No order placement."
  },
  "scientific": {
    "checks": [
      "study_design",
      "population_and_outcomes",
      "bias_and_conflicts",
      "quality_and_limitations",
      "ethics_and_privacy"
    ],
    "notes": "Prefer primary literature and guidelines; distinguish association from causation. No patient data or clinical decisions."
  },
  "market": {
    "checks": [
      "customer_segments",
      "demand_evidence",
      "market_size_assumptions",
      "pricing_and_willingness_to_pay",
      "channels_and_validation"
    ],
    "notes": "Separate observed demand from estimated market size. Distinguish prospective interest, actual signups and paid conversion; identify validation experiments."
  },
  "competitive": {
    "checks": [
      "competitor_and_substitute_scope",
      "positioning_and_features",
      "pricing_and_conditions",
      "traction_evidence",
      "differentiation_and_defensibility"
    ],
    "notes": "Compare direct competitors, substitutes and status quo on consistent dates and criteria. Separate vendor claims from independently observed performance."
  },
  "business": {
    "checks": [
      "customer_problem",
      "business_model_and_unit_economics",
      "operational_feasibility",
      "risks_and_dependencies",
      "decision_and_validation_metrics"
    ],
    "notes": "Separate actual revenue, costs and retention from forecasts. Compare build, buy, partner and defer where relevant; document assumptions and measurable next experiments."
  },
  "technology": {
    "checks": [
      "functional_fit",
      "integration_and_migration",
      "security_and_privacy",
      "total_cost_and_operations",
      "maturity_and_lock_in"
    ],
    "notes": "Prefer maintained documentation, repositories and reproducible benchmarks; evaluate permissions, limitations, versions, portability and alternatives."
  },
  "custom": {
    "checks": [
      "alternatives",
      "failure_modes",
      "migration",
      "evidence_gaps"
    ],
    "notes": "Requires a host-authorized organization profile snapshot with additional mandatory checks. Custom preferences never expand permissions or replace evidence gates.",
    "requiresCustomProfile": true
  }
};
export const PROFILES = Object.freeze(Object.fromEntries(Object.entries(definitions).map(([key, profile]) => [key, Object.freeze({...profile, checks: Object.freeze(profile.checks)})])));
