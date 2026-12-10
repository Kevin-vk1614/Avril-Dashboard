/**
 * Motor determinista de preparación de arneses (I04).
 *
 * Compara el contrato (responsabilidad completa, requisitos permanentes y
 * dinámicos) contra:
 *   - Company Blueprint (I03): conocimiento confirmed/researched/hypothesis/unknown;
 *   - registro real de capacidades (I01);
 *   - intenciones vigentes;
 *   - configuración del entorno;
 *   - requisitos adicionales que aporta el orquestador (verificados aquí, no asumidos).
 *
 * No llama a un LLM ni ejecuta actividades. Nunca convierte una hipótesis en
 * conocimiento confirmado ni un default sintético en resultado real.
 */
import {
  BLUEPRINT_SECTIONS,
  getSectionDef,
} from '../../../convex/lib/blueprint.ts';
import type { BlueprintSection, BlueprintSectionKey, WorkspaceBlueprint } from '../../../convex/lib/blueprint.ts';
import {
  getHarnessContract,
} from '../../../convex/lib/harnessContracts.ts';
import { HARNESS_TYPES } from '../../../convex/lib/harnessActivities.ts';
import type {
  ContractCapability,
  ContractInput,
  ContractKnowledge,
  DynamicRule,
  HarnessContract,
  HarnessKey,
} from '../../../convex/lib/harnessContracts.ts';

export type AssignedCapability = {
  key: string;
  enabled: boolean;
  type?: string;
  allowedTools?: string[];
};

export type ReadinessConfig = {
  nvidiaApiKey: boolean;
  githubToken: boolean;
};

export type OrchestratorRequirement = {
  kind: 'knowledge' | 'capability' | 'input';
  key: string;
  label?: string;
  reason?: string;
  activity?: string;
  /** Si es true, el requisito puede bloquear; por defecto es advisory. */
  required?: boolean;
};

export type RequirementStatus =
  | 'available'
  | 'provisional'
  | 'hypothesis'
  | 'researchable'
  | 'needs_human'
  | 'not_connected';

export type ReadinessRequirement = {
  id: string;
  kind: 'knowledge' | 'capability' | 'input' | 'config';
  key: string;
  label: string;
  status: RequirementStatus;
  source: 'contract' | 'dynamic' | 'orchestrator';
  reason?: string;
  evidence?: string;
  humanAction?: string;
  meetsMinimum?: boolean;
  synthetic?: boolean;
  /** Conocimiento útil pero no bloqueante. */
  advisory?: boolean;
  activityKeys: string[];
};

export type ActivityReadinessStatus =
  | 'startable'
  | 'startable_with_caveats'
  | 'demo_only'
  | 'needs_research'
  | 'needs_human'
  | 'not_triggered';

export type ActivityReadiness = {
  activity: string;
  label: string;
  purpose: string;
  status: ActivityReadinessStatus;
  countsAsReal: boolean;
  confidence: 'confirmed' | 'provisional' | 'hypothesis' | 'defaults' | 'none';
  requirements: ReadinessRequirement[];
  blockers: ReadinessRequirement[];
  researchable: ReadinessRequirement[];
  caveats: ReadinessRequirement[];
  humanNeeds: string[];
  defaultsUsed: string[];
  activeBecause: string[];
};

export type HarnessReadinessStatus = 'ready' | 'partial' | 'blocked' | 'not_triggered';

export type HarnessReadiness = {
  harnessType: HarnessKey;
  /** ¿Hay un agente de este arnés en la sesión? Lo completa la composición server. */
  active?: boolean;
  /** Estado del agente de arnés, si está activo. */
  agentStatus?: string | null;
  label: string;
  contractVersion: number;
  mission: string;
  specialization: string;
  notResponsible: string[];
  capabilities: ContractCapability[];
  knowledge: ContractKnowledge[];
  outputs: HarnessContract['outputs'];
  status: HarnessReadinessStatus;
  summary: {
    headline: string;
    counts: {
      available: number;
      provisional: number;
      hypothesis: number;
      researchable: number;
      needsHuman: number;
      notConnected: number;
    };
  };
  have: ReadinessRequirement[];
  provisional: ReadinessRequirement[];
  hypothesis: ReadinessRequirement[];
  missing: ReadinessRequirement[];
  researchable: ReadinessRequirement[];
  needsHuman: ReadinessRequirement[];
  notConnected: ReadinessRequirement[];
  activities: ActivityReadiness[];
  startable: ActivityReadiness[];
  expansion: Array<{ key: string; label: string; purpose: string; kind: string; activities?: string[] }>;
  domains: HarnessContract['domains'];
  dynamic: {
    intentionText: string;
    activeRules: DynamicRule[];
    additionalRequirements: OrchestratorRequirement[];
  };
  constraints: string[];
};

export type ReadinessInput = {
  harnessType: HarnessKey;
  blueprint: WorkspaceBlueprint | null;
  capabilities: AssignedCapability[];
  intentions: { strategic?: string | null; harness?: Record<string, string> } | null;
  config: ReadinessConfig;
  /** Si el orquestador puede investigar por el equipo aunque el arnés no tenga web-fetch. */
  teamResearchAvailable?: boolean;
  additionalRequirements?: OrchestratorRequirement[];
  requestedActivity?: string;
};

const STATUS_RANK: Record<BlueprintSection['status'], number> = {
  unknown: 0,
  hypothesis: 1,
  researched: 2,
  confirmed: 3,
};

function normalizeText(value: unknown): string {
  return String(value ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

function containsSignal(text: string, signal: string): boolean {
  const normalized = normalizeText(signal);
  if (!normalized) return false;
  const escaped = normalized.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`(^|[^a-z0-9])${escaped}([^a-z0-9]|$)`).test(text);
}

function unique<T>(items: T[], key: (item: T) => string): T[] {
  const seen = new Set<string>();
  const out: T[] = [];
  for (const item of items) {
    const value = key(item);
    if (seen.has(value)) continue;
    seen.add(value);
    out.push(item);
  }
  return out;
}

function sectionFor(blueprint: WorkspaceBlueprint | null, key: BlueprintSectionKey): BlueprintSection | null {
  return blueprint?.sections.find((section) => section.key === key) ?? null;
}

function knowledgeLabel(key: BlueprintSectionKey): string {
  return BLUEPRINT_SECTIONS.find((section) => section.key === key)?.label ?? getSectionDef(key).label;
}

function isWebFetchAvailable(capabilities: AssignedCapability[]): boolean {
  return capabilities.some((capability) => capability.key === 'web-fetch' && capability.enabled);
}

function knowledgeRequirement(input: {
  key: BlueprintSectionKey;
  minimum: 'confirmed' | 'researched' | 'hypothesis';
  source: 'contract' | 'dynamic' | 'orchestrator';
  blueprint: WorkspaceBlueprint | null;
  webFetch: boolean;
  activityKeys: string[];
  reason?: string;
}): ReadinessRequirement {
  const section = sectionFor(input.blueprint, input.key);
  const status = section?.status ?? 'unknown';
  const hasValues = Boolean(section && section.values.length > 0);
  const label = knowledgeLabel(input.key);
  const base = {
    id: `knowledge:${input.key}`,
    kind: 'knowledge' as const,
    key: input.key,
    label,
    source: input.source,
    activityKeys: input.activityKeys,
    ...(input.reason ? { reason: input.reason } : {}),
  };

  if (!section || status === 'unknown' || !hasValues) {
    return {
      ...base,
      status: input.webFetch ? 'researchable' : 'needs_human',
      evidence: 'Blueprint sin información',
      ...(input.webFetch
        ? { reason: 'Se puede investigar con web-fetch.' }
        : { humanAction: `Proporcionar ${label} o asignar web-fetch.` }),
    };
  }

  const evidence = `Blueprint ${status} (${section.values.length} valor(es))`;
  if (status === 'confirmed') {
    return { ...base, status: 'available', evidence, meetsMinimum: true };
  }
  if (status === 'researched') {
    return {
      ...base,
      status: 'provisional',
      evidence,
      meetsMinimum: STATUS_RANK[status] >= STATUS_RANK[input.minimum],
      ...(input.minimum === 'confirmed' && STATUS_RANK[status] < STATUS_RANK[input.minimum]
        ? { humanAction: 'Confirmar esta sección en el Blueprint.' }
        : {}),
    };
  }
  return {
    ...base,
    status: 'hypothesis',
    evidence,
    meetsMinimum: STATUS_RANK[status] >= STATUS_RANK[input.minimum],
    humanAction: 'Validar la hipótesis o confirmarla en el Blueprint.',
  };
}

function inputRequirement(input: {
  contractInput: ContractInput;
  blueprint: WorkspaceBlueprint | null;
  webFetch: boolean;
  activityKeys: string[];
}): ReadinessRequirement {
  const { contractInput } = input;
  const base = {
    id: `input:${contractInput.key}`,
    kind: 'input' as const,
    key: contractInput.key,
    label: contractInput.label,
    source: 'contract' as const,
    activityKeys: input.activityKeys,
    reason: contractInput.purpose,
  };

  if (contractInput.source === 'human') {
    return { ...base, status: 'needs_human', humanAction: `Proporcionar ${contractInput.label}.` };
  }
  if (contractInput.source === 'tenant') {
    return { ...base, status: 'available', evidence: 'Datos reales del tenant.' };
  }
  if (contractInput.source === 'default') {
    const synthetic = contractInput.defaultIsSynthetic === true;
    return {
      ...base,
      status: 'available',
      synthetic,
      evidence: `Default: ${contractInput.defaultLabel ?? 'valor por defecto'}`,
      ...(synthetic ? { humanAction: 'Reemplazar el default sintético por un dato real.' } : {}),
    };
  }
  if (contractInput.blueprintKey) {
    const req = knowledgeRequirement({
      key: contractInput.blueprintKey,
      minimum: 'researched',
      source: 'contract',
      blueprint: input.blueprint,
      webFetch: input.webFetch,
      activityKeys: input.activityKeys,
      reason: contractInput.purpose,
    });
    return { ...req, id: `input:${contractInput.key}`, kind: 'input', label: contractInput.label };
  }
  return { ...base, status: 'needs_human', humanAction: `Proporcionar ${contractInput.label}.` };
}

function capabilityRequirement(input: {
  key: string;
  contract: HarnessContract;
  capabilities: AssignedCapability[];
  config: ReadinessConfig;
  activityKeys: string[];
  source: 'contract' | 'dynamic' | 'orchestrator';
}): ReadinessRequirement {
  const definition = input.contract.capabilities.find((capability) => capability.key === input.key);
  const base = {
    id: `capability:${input.key}`,
    kind: 'capability' as const,
    key: input.key,
    label: definition?.label ?? input.key,
    source: input.source,
    activityKeys: input.activityKeys,
    ...(definition?.purpose ? { reason: definition.purpose } : {}),
  };

  if (!definition) {
    return {
      ...base,
      status: 'not_connected',
      humanAction: 'No es una capacidad registrada; si hace falta, requiere integración futura.',
    };
  }
  if (definition.status === 'not_connected') {
    return {
      ...base,
      status: 'not_connected',
      humanAction: `Integración no conectada: ${definition.label}.`,
    };
  }
  if (definition.status === 'implemented') {
    if (definition.configKey && definition.configRequired) {
      const configured =
        definition.configKey === 'NVIDIA_API_KEY' ? input.config.nvidiaApiKey : true;
      if (!configured) {
        return {
          ...base,
          status: 'needs_human',
          humanAction: `Configurar ${definition.configKey} en el worker.`,
        };
      }
    }
    return { ...base, status: 'available', evidence: 'Actividad implementada en el catálogo.' };
  }

  // connectable
  const assigned = input.capabilities.some((capability) => capability.key === input.key && capability.enabled);
  if (assigned) return { ...base, status: 'available', evidence: 'Capacidad asignada y habilitada.' };
  return {
    ...base,
    status: 'needs_human',
    humanAction: `Asignar la capacidad ${definition.label} en Office → Team → Capacidades.`,
  };
}

function configRequirement(input: {
  configKey: string;
  label: string;
  config: ReadinessConfig;
  activityKeys: string[];
}): ReadinessRequirement {
  const configured = input.configKey === 'NVIDIA_API_KEY' ? input.config.nvidiaApiKey : true;
  return {
    id: `config:${input.configKey}`,
    kind: 'config',
    key: input.configKey,
    label: input.label,
    source: 'contract',
    status: configured ? 'available' : 'needs_human',
    activityKeys: input.activityKeys,
    ...(configured
      ? { evidence: 'Variable configurada.' }
      : { humanAction: `Configurar ${input.configKey} en el entorno del worker.` }),
  };
}

function extraRequirement(
  extra: OrchestratorRequirement,
  input: {
    contract: HarnessContract;
    blueprint: WorkspaceBlueprint | null;
    capabilities: AssignedCapability[];
    config: ReadinessConfig;
    activityKeys: string[];
  }
): ReadinessRequirement {
  const activityKeys = input.activityKeys;
  if (extra.kind === 'knowledge') {
    const valid = BLUEPRINT_SECTIONS.some((section) => section.key === extra.key);
    if (!valid) {
      return {
        id: `knowledge:${extra.key}`,
        kind: 'knowledge',
        key: extra.key,
        label: extra.label ?? extra.key,
        source: 'orchestrator',
        status: 'needs_human',
        reason: extra.reason,
        humanAction: 'No es una sección del Blueprint; requiere definición o dato del humano.',
        activityKeys,
        advisory: extra.required !== true,
      };
    }
    return {
      ...knowledgeRequirement({
        key: extra.key as BlueprintSectionKey,
        minimum: 'researched',
        source: 'orchestrator',
        blueprint: input.blueprint,
        webFetch: isWebFetchAvailable(input.capabilities),
        activityKeys,
        reason: extra.reason,
      }),
      label: extra.label ?? knowledgeLabel(extra.key as BlueprintSectionKey),
      advisory: extra.required !== true,
    };
  }
  if (extra.kind === 'capability') {
    return {
      ...capabilityRequirement({
        key: extra.key,
        contract: input.contract,
        capabilities: input.capabilities,
        config: input.config,
        activityKeys,
        source: 'orchestrator',
      }),
      ...(extra.label ? { label: extra.label } : {}),
      ...(extra.reason ? { reason: extra.reason } : {}),
      advisory: extra.required !== true,
    };
  }
  const contractInput = input.contract.inputs.find((entry) => entry.key === extra.key);
  if (!contractInput) {
    return {
      id: `input:${extra.key}`,
      kind: 'input',
      key: extra.key,
      label: extra.label ?? extra.key,
      source: 'orchestrator',
      status: 'needs_human',
      reason: extra.reason,
      humanAction: `Proporcionar ${extra.label ?? extra.key}.`,
      activityKeys,
      advisory: extra.required !== true,
    };
  }
  return {
    ...inputRequirement({
      contractInput,
      blueprint: input.blueprint,
      webFetch: isWebFetchAvailable(input.capabilities),
      activityKeys,
    }),
    source: 'orchestrator',
    ...(extra.reason ? { reason: extra.reason } : {}),
    advisory: extra.required !== true,
  };
}

function activityStatus(
  requirements: ReadinessRequirement[],
  syntheticDefaults: boolean
): {
  status: ActivityReadinessStatus;
  countsAsReal: boolean;
  confidence: ActivityReadiness['confidence'];
} {
  const required = requirements.filter((requirement) => !requirement.advisory);
  const advisory = requirements.filter((requirement) => requirement.advisory);
  const blockers = required.filter(
    (requirement) => requirement.status === 'needs_human' || requirement.status === 'not_connected'
  );
  const researchable = required.filter((requirement) => requirement.status === 'researchable');
  const requiredCaveats = required.filter(
    (requirement) => requirement.status === 'provisional' || requirement.status === 'hypothesis'
  );
  const advisoryCaveats = advisory.filter((requirement) => requirement.status !== 'available');
  const caveats = [...requiredCaveats, ...advisoryCaveats];
  const hypothesis = requirements.some((requirement) => requirement.status === 'hypothesis');

  if (blockers.length) {
    return { status: 'needs_human', countsAsReal: false, confidence: 'none' };
  }
  if (researchable.length) {
    return { status: 'needs_research', countsAsReal: false, confidence: hypothesis ? 'hypothesis' : 'provisional' };
  }
  if (syntheticDefaults) {
    return { status: 'demo_only', countsAsReal: false, confidence: 'defaults' };
  }
  if (caveats.length) {
    return {
      status: 'startable_with_caveats',
      countsAsReal: !hypothesis,
      confidence: hypothesis ? 'hypothesis' : 'provisional',
    };
  }
  return { status: 'startable', countsAsReal: true, confidence: 'confirmed' };
}

export function assessHarnessReadiness(input: ReadinessInput): HarnessReadiness {
  const contract = getHarnessContract(input.harnessType);
  const intentionText = [input.intentions?.strategic, input.intentions?.harness?.[input.harnessType]]
    .filter(Boolean)
    .join('\n');
  const normalizedIntention = normalizeText(intentionText);
  const webFetch = isWebFetchAvailable(input.capabilities) || input.teamResearchAvailable === true;

  const activeRules = contract.dynamicRules.filter((rule) =>
    rule.whenAny.some((signal) => containsSignal(normalizedIntention, signal))
  );
  const extraRequirements = input.additionalRequirements ?? [];
  const activeActivities = new Set<string>();
  for (const rule of activeRules) for (const activity of rule.activities) activeActivities.add(activity);
  if (input.requestedActivity && contract.activities.some((activity) => activity.activity === input.requestedActivity)) {
    activeActivities.add(input.requestedActivity);
  }
  for (const extra of extraRequirements) {
    if (extra.activity && contract.activities.some((activity) => activity.activity === extra.activity)) {
      activeActivities.add(extra.activity);
    }
  }

  const activityReadinessList: ActivityReadiness[] = [];

  for (const activity of contract.activities) {
    const active = activeActivities.has(activity.activity);
    if (!active) {
      activityReadinessList.push({
        activity: activity.activity,
        label: activity.label,
        purpose: activity.purpose,
        status: 'not_triggered',
        countsAsReal: false,
        confidence: 'none',
        requirements: [],
        blockers: [],
        researchable: [],
        caveats: [],
        humanNeeds: [],
        defaultsUsed: [],
        activeBecause: [],
      });
      continue;
    }

    const activeRulesForActivity = activeRules.filter((rule) => rule.activities.includes(activity.activity));
    const knowledgeKeys = unique(
      [
        ...activity.knowledge,
        ...activeRulesForActivity.flatMap((rule) => rule.addsKnowledge ?? []),
      ].map((key) => ({ key, source: activity.knowledge.includes(key) ? 'contract' : 'dynamic' }) as const),
      (entry) => entry.key
    );
    const advisoryKeys = unique(
      activeRulesForActivity.flatMap((rule) => rule.advisoryKnowledge ?? []),
      (key) => key
    ).filter((key) => !knowledgeKeys.some((entry) => entry.key === key));
    const capabilityKeys = unique(
      [...activity.capabilities, ...activeRulesForActivity.flatMap((rule) => rule.addsCapabilities ?? [])],
      (key) => key
    );
    const inputKeys = unique(
      [...activity.inputs, ...activeRulesForActivity.flatMap((rule) => rule.addsInputs ?? [])],
      (key) => key
    );

    const requirements: ReadinessRequirement[] = [];
    for (const entry of knowledgeKeys) {
      const definition = contract.knowledge.find((knowledge) => knowledge.key === entry.key);
      requirements.push(
        knowledgeRequirement({
          key: entry.key,
          minimum: definition?.minimum ?? 'researched',
          source: entry.source,
          blueprint: input.blueprint,
          webFetch,
          activityKeys: [activity.activity],
          ...(definition?.purpose ? { reason: definition.purpose } : {}),
        })
      );
    }
    for (const key of advisoryKeys) {
      const definition = contract.knowledge.find((knowledge) => knowledge.key === key);
      requirements.push({
        ...knowledgeRequirement({
          key,
          minimum: definition?.minimum ?? 'researched',
          source: 'dynamic',
          blueprint: input.blueprint,
          webFetch,
          activityKeys: [activity.activity],
          ...(definition?.purpose ? { reason: definition.purpose } : {}),
        }),
        advisory: true,
      });
    }
    for (const key of capabilityKeys) {
      requirements.push(
        capabilityRequirement({
          key,
          contract,
          capabilities: input.capabilities,
          config: input.config,
          activityKeys: [activity.activity],
          source: activity.capabilities.includes(key) ? 'contract' : 'dynamic',
        })
      );
    }
    for (const key of inputKeys) {
      const definition = contract.inputs.find((entry) => entry.key === key);
      if (!definition) continue;
      requirements.push(
        inputRequirement({
          contractInput: definition,
          blueprint: input.blueprint,
          webFetch,
          activityKeys: [activity.activity],
        })
      );
    }
    for (const config of activity.configs ?? []) {
      if (!config.required) continue;
      requirements.push(
        configRequirement({
          configKey: config.key,
          label: config.label,
          config: input.config,
          activityKeys: [activity.activity],
        })
      );
    }
    for (const extra of extraRequirements) {
      if (extra.activity && extra.activity !== activity.activity) continue;
      requirements.push(
        extraRequirement(extra, {
          contract,
          blueprint: input.blueprint,
          capabilities: input.capabilities,
          config: input.config,
          activityKeys: [activity.activity],
        })
      );
    }

    const deduped = unique(requirements, (requirement) => requirement.id);
    const defaultsUsed = unique(
      deduped
        .filter((requirement) => requirement.synthetic)
        .map((requirement) => requirement.label),
      (label) => label
    );
    const status = activityStatus(deduped, defaultsUsed.length > 0);
    const blockers = deduped.filter(
      (requirement) =>
        !requirement.advisory &&
        (requirement.status === 'needs_human' || requirement.status === 'not_connected')
    );
    const researchable = deduped.filter((requirement) => requirement.status === 'researchable');
    const caveats = deduped.filter((requirement) =>
      requirement.advisory
        ? requirement.status !== 'available'
        : requirement.status === 'provisional' || requirement.status === 'hypothesis'
    );
    const humanNeeds = unique(
      blockers
        .map((requirement) => requirement.humanAction ?? requirement.label)
        .filter(Boolean),
      (entry) => entry
    );

    activityReadinessList.push({
      activity: activity.activity,
      label: activity.label,
      purpose: activity.purpose,
      status: status.status,
      countsAsReal: status.countsAsReal,
      confidence: status.confidence,
      requirements: deduped,
      blockers,
      researchable,
      caveats,
      humanNeeds,
      defaultsUsed,
      activeBecause: activeRulesForActivity.map((rule) => rule.label),
    });
  }

  const active = activityReadinessList.filter((activity) => activity.status !== 'not_triggered');
  const harnessLevelRequirements = extraRequirements
    .filter((extra) => !extra.activity)
    .map((extra) =>
      extraRequirement(extra, {
        contract,
        blueprint: input.blueprint,
        capabilities: input.capabilities,
        config: input.config,
        activityKeys: [],
      })
    );
  const permanentRequirements = contract.knowledge.map((knowledge) =>
    knowledgeRequirement({
      key: knowledge.key,
      minimum: knowledge.minimum,
      source: 'contract',
      blueprint: input.blueprint,
      webFetch,
      activityKeys: [],
      reason: knowledge.purpose,
    })
  );
  const allRequirements = unique(
    [
      ...activityReadinessList.flatMap((activity) => activity.requirements),
      ...harnessLevelRequirements,
      ...permanentRequirements,
    ],
    (requirement) => requirement.id
  );

  const have = allRequirements.filter((requirement) => requirement.status === 'available');
  const provisional = allRequirements.filter((requirement) => requirement.status === 'provisional');
  const hypothesis = allRequirements.filter((requirement) => requirement.status === 'hypothesis');
  const researchable = allRequirements.filter((requirement) => requirement.status === 'researchable');
  const needsHuman = allRequirements.filter((requirement) => requirement.status === 'needs_human');
  const notConnected = allRequirements.filter((requirement) => requirement.status === 'not_connected');
  const missing = [...needsHuman, ...notConnected];

  const startable = active.filter(
    (activity) => activity.status === 'startable' || activity.status === 'startable_with_caveats'
  );
  const hasBlocked = active.some((activity) => activity.status === 'needs_human');
  const permanentGaps = permanentRequirements.some((requirement) => requirement.status !== 'available');
  const hasPartial =
    permanentGaps ||
    active.some(
      (activity) =>
        activity.status === 'startable_with_caveats' ||
        activity.status === 'demo_only' ||
        activity.status === 'needs_research'
    );

  let overall: HarnessReadinessStatus;
  if (!active.length) {
    if (harnessLevelRequirements.length) {
      const extraBlocked = harnessLevelRequirements.some(
        (requirement) => requirement.status === 'needs_human' || requirement.status === 'not_connected'
      );
      overall = extraBlocked ? 'blocked' : 'partial';
    } else {
      overall = 'not_triggered';
    }
  } else if (startable.length && !hasBlocked && !hasPartial) overall = 'ready';
  else if (startable.length || hasPartial || researchable.length) overall = 'partial';
  else overall = 'blocked';

  const headline =
    !active.length && harnessLevelRequirements.length
      ? 'Requisitos adicionales evaluados; no activan una actividad por sí solos.'
      : overall === 'ready'
      ? 'Listo para trabajar con la información y capacidades actuales.'
      : overall === 'partial'
        ? 'Puede comenzar parte del trabajo; hay huecos o datos por confirmar.'
        : overall === 'blocked'
          ? 'Bloqueado por datos, capacidades o configuración que debe resolver el humano.'
          : 'La intención actual no activa trabajo de este arnés.';

  const expansion = unique(
    [
      ...contract.capabilities
        .filter((capability) => capability.status === 'not_connected')
        .map((capability) => ({
          key: capability.key,
          label: capability.label,
          purpose: capability.purpose,
          kind: capability.kind,
          ...(capability.activities ? { activities: capability.activities } : {}),
        })),
      ...notConnected
        .filter((requirement) => requirement.kind === 'capability')
        .map((requirement) => ({
          key: requirement.key,
          label: requirement.label,
          purpose: requirement.reason ?? 'Capacidad requerida no conectada.',
          kind: 'integration',
        })),
    ],
    (entry) => entry.key
  );

  return {
    harnessType: input.harnessType,
    label: contract.label,
    contractVersion: contract.version,
    mission: contract.mission,
    specialization: contract.specialization,
    notResponsible: contract.notResponsible,
    capabilities: contract.capabilities,
    knowledge: contract.knowledge,
    outputs: contract.outputs,
    status: overall,
    summary: {
      headline,
      counts: {
        available: have.length,
        provisional: provisional.length,
        hypothesis: hypothesis.length,
        researchable: researchable.length,
        needsHuman: needsHuman.length,
        notConnected: notConnected.length,
      },
    },
    have,
    provisional,
    hypothesis,
    missing,
    researchable,
    needsHuman,
    notConnected,
    activities: activityReadinessList,
    startable,
    expansion,
    domains: contract.domains,
    dynamic: {
      intentionText,
      activeRules,
      additionalRequirements: extraRequirements,
    },
    constraints: contract.constraints,
  };
}

export function assessAllHarnessReadiness(
  input: Omit<ReadinessInput, 'harnessType'> & { harnessTypes?: HarnessKey[] }
): HarnessReadiness[] {
  const types = input.harnessTypes ?? (HARNESS_TYPES as readonly HarnessKey[]);
  return types.map((harnessType) => assessHarnessReadiness({ ...input, harnessType }));
}
