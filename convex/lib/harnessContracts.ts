/**
 * Contratos canónicos de los cuatro arneses nativos (I04).
 *
 * Un contrato describe la responsabilidad COMPLETA del arnés (no solo lo ya
 * implementado), sus requisitos permanentes y las reglas que activan requisitos
 * dinámicos a partir de la intención. El motor de preparación (src/modules/harness)
 * compara estos requisitos con Blueprint, capacidades e intenciones reales.
 *
 * Las capacidades `not_connected` son oportunidades de ampliación: se muestran,
 * pero no se ejecutan ni se simulan.
 */
import type { BlueprintSectionKey } from './blueprint';

export const CONTRACT_VERSION = 1;

export type HarnessKey = 'marketing' | 'prospecting' | 'b2b' | 'support' | 'research';

export type CapabilityStatus = 'implemented' | 'connectable' | 'not_connected';

export type ContractCapability = {
  key: string;
  label: string;
  kind: 'activity' | 'extension' | 'integration';
  status: CapabilityStatus;
  purpose: string;
  /** Actividades que usan esta capacidad (si aplica). */
  activities?: string[];
  /** Variable de entorno requerida (p. ej. NVIDIA_API_KEY). */
  configKey?: string;
  configRequired?: boolean;
};

export type ContractKnowledge = {
  key: BlueprintSectionKey;
  label: string;
  purpose: string;
  minimum: 'confirmed' | 'researched' | 'hypothesis';
};

export type ContractInput = {
  key: string;
  label: string;
  purpose: string;
  source: 'blueprint' | 'human' | 'default' | 'tenant';
  blueprintKey?: BlueprintSectionKey;
  defaultLabel?: string;
  defaultIsSynthetic?: boolean;
};

export type ContractConfig = {
  key: string;
  label: string;
  required: boolean;
};

export type ContractActivity = {
  activity: string;
  label: string;
  purpose: string;
  knowledge: BlueprintSectionKey[];
  capabilities: string[];
  inputs: string[];
  configs?: ContractConfig[];
  /** Puede ejecutarse con datos de ejemplo, pero no produce resultados reales. */
  supportsDefaults?: boolean;
  defaultDataLabel?: string;
};

export type ContractDomain = {
  id: string;
  label: string;
  description: string;
  implemented: 'full' | 'partial' | 'none';
  activities: string[];
  capabilities: string[];
};

export type DynamicRule = {
  id: string;
  label: string;
  whenAny: string[];
  activities: string[];
  addsKnowledge?: BlueprintSectionKey[];
  /** Conocimiento útil para interpretar, pero no bloquea la actividad. */
  advisoryKnowledge?: BlueprintSectionKey[];
  addsCapabilities?: string[];
  addsInputs?: string[];
};

export type HarnessContract = {
  harnessType: HarnessKey;
  version: number;
  label: string;
  mission: string;
  specialization: string;
  notResponsible: string[];
  domains: ContractDomain[];
  knowledge: ContractKnowledge[];
  capabilities: ContractCapability[];
  inputs: ContractInput[];
  outputs: Array<{ key: string; label: string; description: string }>;
  constraints: string[];
  activities: ContractActivity[];
  dynamicRules: DynamicRule[];
};

const SHARED_INPUTS = {
  website: {
    key: 'website',
    label: 'Sitio web',
    purpose: 'Página pública que se puede leer para verificar información.',
    source: 'blueprint',
    blueprintKey: 'website',
  },
} as const;

export const HARNESS_CONTRACTS: Record<HarnessKey, HarnessContract> = {
  marketing: {
    harnessType: 'marketing',
    version: CONTRACT_VERSION,
    label: 'Marketing',
    mission:
      'Convertir la propuesta de valor en demanda: posicionamiento, contenido, campañas y conversión de la landing.',
    specialization: 'Marketing y conversión; no hace outreach de ventas ni soporte.',
    notResponsible: [
      'Contactar leads o enviar correos comerciales.',
      'Responder tickets de soporte.',
      'Publicar, pagar anuncios o cambiar precios sin aprobación humana.',
      'Modificar el producto o la web en producción.',
    ],
    domains: [
      {
        id: 'positioning',
        label: 'Posicionamiento y mensaje',
        description: 'Claridad de propuesta de valor, ICP y mensajes por canal.',
        implemented: 'partial',
        activities: ['site_audit'],
        capabilities: ['web-fetch'],
      },
      {
        id: 'content',
        label: 'Contenido',
        description: 'Piezas de contenido, copy y materiales de campaña.',
        implemented: 'partial',
        activities: ['marketing_campaign'],
        capabilities: ['marketing_campaign'],
      },
      {
        id: 'conversion',
        label: 'Conversión de landing',
        description: 'Diagnóstico de la página y mejoras de captación.',
        implemented: 'full',
        activities: ['site_audit'],
        capabilities: ['site_audit'],
      },
      {
        id: 'distribution',
        label: 'Distribución y publicación',
        description: 'Publicar en redes, email o comunidades.',
        implemented: 'none',
        activities: [],
        capabilities: ['social_publishing', 'email_platform'],
      },
      {
        id: 'paid_media',
        label: 'Medios pagados',
        description: 'Anuncios y campañas de pago.',
        implemented: 'none',
        activities: [],
        capabilities: ['ads_platform'],
      },
      {
        id: 'analytics',
        label: 'Analítica y atribución',
        description: 'Medir tráfico, conversión y atribución por canal.',
        implemented: 'none',
        activities: [],
        capabilities: ['analytics'],
      },
      {
        id: 'waitlist',
        label: 'Captura de waitlist',
        description: 'Formulario, altas y seguimiento de la waitlist.',
        implemented: 'none',
        activities: [],
        capabilities: ['waitlist_backend'],
      },
    ],
    knowledge: [
      { key: 'identity', label: 'Identidad', purpose: 'Qué es la empresa.', minimum: 'researched' },
      { key: 'value_proposition', label: 'Propuesta de valor', purpose: 'Qué promete y por qué.', minimum: 'researched' },
      { key: 'ideal_customer', label: 'Cliente ideal', purpose: 'A quién le habla.', minimum: 'researched' },
    ],
    capabilities: [
      { key: 'site_audit', label: 'Auditoría de página', kind: 'activity', status: 'implemented', purpose: 'Diagnóstico de title, meta, CTAs y contenido.', activities: ['site_audit'] },
      { key: 'marketing_campaign', label: 'Campaña original', kind: 'activity', status: 'implemented', purpose: 'Briefing → investigación → copy → fact-check.', activities: ['marketing_campaign'], configKey: 'NVIDIA_API_KEY', configRequired: true },
      { key: 'web-fetch', label: 'Lectura web', kind: 'extension', status: 'connectable', purpose: 'Leer una URL pública para investigar.', activities: ['site_audit'] },
      { key: 'social_publishing', label: 'Publicación en redes', kind: 'integration', status: 'not_connected', purpose: 'Publicar contenido en redes sociales.' },
      { key: 'email_platform', label: 'Email marketing', kind: 'integration', status: 'not_connected', purpose: 'Secuencias y envíos de email.' },
      { key: 'ads_platform', label: 'Plataforma de anuncios', kind: 'integration', status: 'not_connected', purpose: 'Crear y medir campañas pagadas.' },
      { key: 'analytics', label: 'Analítica', kind: 'integration', status: 'not_connected', purpose: 'Medir tráfico y conversión.' },
      { key: 'waitlist_backend', label: 'Waitlist (Avril Data)', kind: 'extension', status: 'implemented', purpose: 'Altas y conteo de waitlist en la colección waitlist_signups.' },
    ],
    inputs: [
      { ...SHARED_INPUTS.website },
      { key: 'offer', label: 'Oferta/CTA', purpose: 'Qué se ofrece y qué acción se pide.', source: 'human' },
      { key: 'briefing', label: 'Briefing de campaña', purpose: 'Tema, audiencia y objetivo de las piezas.', source: 'default', defaultLabel: 'briefing sintético original', defaultIsSynthetic: true },
      { key: 'channels', label: 'Canales', purpose: 'Dónde se distribuye.', source: 'blueprint', blueprintKey: 'channels' },
    ],
    outputs: [
      { key: 'conversion_audit', label: 'Auditoría de conversión', description: 'Hallazgos y recomendaciones sobre la landing.' },
      { key: 'content_drafts', label: 'Piezas de contenido', description: 'Copy y materiales listos para revisión.' },
      { key: 'campaign_plan', label: 'Plan de campaña', description: 'Mensaje, audiencia, canales y CTA.' },
    ],
    constraints: [
      'No publica ni envía nada.',
      'No inventa claims, cifras ni testimonios.',
      'Los datos sintéticos/defaults no cuentan como resultados reales.',
      'marketing_campaign requiere NVIDIA_API_KEY.',
      'Los datos de Blueprint en estado hypothesis no equivalen a información confirmada.',
    ],
    activities: [
      {
        activity: 'site_audit',
        label: 'Auditar página pública',
        purpose: 'Diagnóstico de conversión de la landing.',
        knowledge: [],
        capabilities: ['site_audit'],
        inputs: ['website'],
      },
      {
        activity: 'marketing_campaign',
        label: 'Campaña de marketing',
        purpose: 'Piezas de contenido con investigación y fact-check.',
        knowledge: ['value_proposition', 'ideal_customer', 'products_services', 'channels'],
        capabilities: ['marketing_campaign'],
        inputs: ['briefing'],
        configs: [{ key: 'NVIDIA_API_KEY', label: 'NVIDIA_API_KEY', required: true }],
        supportsDefaults: true,
        defaultDataLabel: 'briefing sintético original',
      },
    ],
    dynamicRules: [
      {
        id: 'waitlist_landing',
        label: 'Waitlist / landing / conversión',
        whenAny: ['waitlist', 'landing', 'conversion', 'conversión', 'auditar', 'auditoria', 'auditoría', 'web', 'sitio', 'captacion', 'captación'],
        activities: ['site_audit'],
        advisoryKnowledge: ['value_proposition', 'ideal_customer', 'channels'],
        addsInputs: ['website'],
      },
      {
        id: 'content_campaign',
        label: 'Contenido y campaña',
        whenAny: ['campana', 'campaña', 'campaign', 'contenido', 'copy', 'post', 'anuncio', 'newsletter'],
        activities: ['marketing_campaign'],
        addsKnowledge: ['products_services', 'channels'],
        addsInputs: ['briefing'],
      },
      {
        id: 'distribution',
        label: 'Distribución',
        whenAny: ['canal', 'canales', 'distribucion', 'distribución', 'redes', 'comunidad', 'comunidades'],
        activities: [],
        advisoryKnowledge: ['channels'],
      },
    ],
  },

  prospecting: {
    harnessType: 'prospecting',
    version: CONTRACT_VERSION,
    label: 'Prospección',
    mission:
      'Descubrir, verificar y priorizar compradores potenciales con evidencia pública; preparar el siguiente paso comercial.',
    specialization: 'Descubrimiento y priorización de audiencia; no envía mensajes ni cierra ventas.',
    notResponsible: [
      'Contactar o enviar mensajes a los candidatos.',
      'Calificar empresas por su web (eso es B2B).',
      'Escribir campañas o contenido.',
      'Comprar bases de datos o scrapear fuentes no públicas.',
    ],
    domains: [
      { id: 'discovery', label: 'Descubrimiento de audiencia', description: 'Encontrar candidatos con señales.', implemented: 'full', activities: ['github_discovery', 'github_discovery_original', 'discover_prospects'], capabilities: ['github_discovery', 'github_discovery_original', 'discover_prospects'] },
      { id: 'verification', label: 'Verificación', description: 'Comprobar actividad y señales reales.', implemented: 'full', activities: ['github_discovery', 'github_discovery_original', 'discover_prospects'], capabilities: ['github_discovery', 'discover_prospects'] },
      { id: 'prioritization', label: 'Priorización', description: 'Ordenar por encaje y evidencia.', implemented: 'full', activities: ['github_discovery', 'github_discovery_original', 'discover_prospects'], capabilities: ['github_discovery', 'discover_prospects'] },
      { id: 'outreach', label: 'Secuencias de outreach', description: 'Mensajes y seguimiento.', implemented: 'none', activities: [], capabilities: ['email_sequencer'] },
      { id: 'crm', label: 'CRM interno', description: 'Registrar candidatos y estados en Avril Data.', implemented: 'partial', activities: ['discover_prospects'], capabilities: ['crm'] },
      { id: 'sources', label: 'Otras fuentes', description: 'LinkedIn, directorios y comunidades.', implemented: 'none', activities: [], capabilities: ['linkedin', 'community_search'] },
    ],
    knowledge: [
      { key: 'ideal_customer', label: 'Cliente ideal', purpose: 'Criterios de encaje y priorización.', minimum: 'researched' },
      { key: 'value_proposition', label: 'Propuesta de valor', purpose: 'Qué problema resuelve Avril.', minimum: 'researched' },
    ],
    capabilities: [
      { key: 'github_discovery', label: 'Descubrimiento GitHub', kind: 'activity', status: 'implemented', purpose: 'Búsqueda y verificación de perfiles.', activities: ['github_discovery'] },
      { key: 'github_discovery_original', label: 'Prospección original', kind: 'activity', status: 'implemented', purpose: 'Pipeline original con 7 búsquedas.', activities: ['github_discovery_original'] },
      { key: 'discover_prospects', label: 'Descubrimiento general', kind: 'activity', status: 'implemented', purpose: 'Buscar, verificar y persistir prospectos con una fuente habilitada.', activities: ['discover_prospects'] },
      { key: 'web-fetch', label: 'Lectura web', kind: 'extension', status: 'connectable', purpose: 'Leer perfiles o páginas públicas.' },
      { key: 'linkedin', label: 'LinkedIn', kind: 'integration', status: 'not_connected', purpose: 'Descubrir perfiles profesionales.' },
      { key: 'crm', label: 'CRM (Avril Data)', kind: 'extension', status: 'implemented', purpose: 'Registrar candidatos y estados en las colecciones del workspace.' },
      { key: 'email_sequencer', label: 'Secuencias de email', kind: 'integration', status: 'not_connected', purpose: 'Contactar y hacer seguimiento.' },
      { key: 'community_search', label: 'Comunidades', kind: 'integration', status: 'not_connected', purpose: 'Buscar en comunidades y foros.' },
    ],
    inputs: [
      { key: 'queries', label: 'Búsquedas', purpose: 'Términos de GitHub.', source: 'default', defaultLabel: 'búsquedas por defecto del arnés', defaultIsSynthetic: false },
      { key: 'maxCandidates', label: 'Máximo de candidatos', purpose: 'Tope de verificación.', source: 'default', defaultLabel: '20 candidatos', defaultIsSynthetic: false },
      { key: 'objective', label: 'Objetivo de búsqueda', purpose: 'Qué personas u organizaciones se buscan.', source: 'human' },
      { key: 'icp', label: 'Criterios de encaje', purpose: 'Criterios positivos y negativos.', source: 'human' },
      { key: 'entityType', label: 'Tipo de entidad', purpose: 'Persona u organización.', source: 'human' },
      { key: 'quantity', label: 'Registros nuevos objetivo', purpose: 'Tope de persistencia.', source: 'human' },
      { key: 'collectionKey', label: 'Colección destino', purpose: 'Destino en Avril Data.', source: 'human' },
      { key: 'sourceKey', label: 'Fuente de búsqueda', purpose: 'Capacidad habilitada preferida.', source: 'human' },
    ],
    outputs: [
      { key: 'verified_profiles', label: 'Perfiles verificados', description: 'Candidatos con evidencia y prioridad.' },
      { key: 'rejections', label: 'Rechazos', description: 'Motivos por los que se descartó un candidato.' },
      { key: 'next_step', label: 'Siguiente paso', description: 'A quién contactar y por qué.' },
    ],
    constraints: [
      'No contacta ni envía mensajes.',
      'No inventa perfiles, handles ni actividad.',
      'Sin GITHUB_TOKEN el límite de API es bajo; no es bloqueante.',
      'Los defaults de búsqueda no sustituyen el ICP del Blueprint.',
      'El descubrimiento general solo escribe en la colección autorizada y exige evidencia textual.',
    ],
    activities: [
      {
        activity: 'discover_prospects',
        label: 'Descubrimiento general',
        purpose: 'Buscar, verificar y persistir prospectos con una fuente habilitada.',
        knowledge: ['ideal_customer', 'value_proposition'],
        capabilities: ['discover_prospects'],
        inputs: ['objective', 'icp', 'entityType', 'quantity', 'collectionKey', 'sourceKey', 'maxCandidates'],
        configs: [],
        supportsDefaults: false,
        defaultDataLabel: 'sin defaults: objetivo y colección son humanos',
      },
      {
        activity: 'github_discovery',
        label: 'Descubrimiento rápido',
        purpose: 'Búsqueda, verificación y top 5.',
        knowledge: ['ideal_customer'],
        capabilities: ['github_discovery'],
        inputs: ['queries', 'maxCandidates'],
        configs: [{ key: 'GITHUB_TOKEN', label: 'GITHUB_TOKEN', required: false }],
        supportsDefaults: true,
        defaultDataLabel: 'búsquedas por defecto (reales, no sintéticas)',
      },
      {
        activity: 'github_discovery_original',
        label: 'Pipeline original',
        purpose: 'Prototipo original de 7 búsquedas.',
        knowledge: ['ideal_customer'],
        capabilities: ['github_discovery_original'],
        inputs: [],
        configs: [{ key: 'GITHUB_TOKEN', label: 'GITHUB_TOKEN', required: false }],
      },
    ],
    dynamicRules: [
      {
        id: 'general_discovery',
        label: 'Prospectos / búsqueda general',
        whenAny: ['prospecto', 'prospectos', 'allowlist', 'busca', 'buscar', 'descubrir'],
        activities: ['discover_prospects'],
        addsKnowledge: ['ideal_customer'],
        addsInputs: ['objective', 'collectionKey'],
      },
      {
        id: 'lead_discovery',
        label: 'Leads / perfiles / GitHub',
        whenAny: ['lead', 'leads', 'perfil', 'perfiles', 'prospecto', 'prospectos', 'prospeccion', 'prospección', 'github', 'audiencia', 'candidatos'],
        activities: ['github_discovery'],
        addsKnowledge: ['ideal_customer', 'value_proposition'],
        addsInputs: ['queries'],
      },
      {
        id: 'original_pipeline',
        label: 'Pipeline original',
        whenAny: ['pipeline original', 'github_discovery_original', 'prototipo'],
        activities: ['github_discovery_original'],
        addsKnowledge: ['ideal_customer'],
      },
    ],
  },

  b2b: {
    harnessType: 'b2b',
    version: CONTRACT_VERSION,
    label: 'B2B',
    mission:
      'Calificar empresas y solicitudes B2B, detectar información faltante y preparar borradores de respuesta sin enviarlos.',
    specialization: 'Calificación y captación B2B; no envía ni negocia.',
    notResponsible: [
      'Enviar correos o propuestas.',
      'Negociar precios o firmar contratos.',
      'Calificar personas individuales (eso es prospección).',
      'Sincronizar con un CRM externo (HubSpot/Salesforce) sin integración.',
    ],
    domains: [
      { id: 'inbound', label: 'Captación entrante', description: 'Clasificar solicitudes y detectar datos faltantes.', implemented: 'full', activities: ['b2b_intake_original'], capabilities: ['b2b_intake_original'] },
      { id: 'qualification', label: 'Calificación de cuentas', description: 'Puntuar encaje por señales públicas.', implemented: 'full', activities: ['account_qualification'], capabilities: ['account_qualification'] },
      { id: 'stakeholders', label: 'Mapa de decisores', description: 'Identificar roles y contacto.', implemented: 'none', activities: [], capabilities: ['contact_enrichment'] },
      { id: 'proposals', label: 'Propuestas', description: 'Generar propuesta comercial.', implemented: 'none', activities: [], capabilities: ['proposal_builder'] },
      { id: 'crm', label: 'CRM interno', description: 'Registrar cuentas y oportunidades en Avril Data.', implemented: 'partial', activities: [], capabilities: ['crm'] },
      { id: 'outreach', label: 'Outreach y agenda', description: 'Contactar y agendar.', implemented: 'none', activities: [], capabilities: ['email_sequencer', 'calendar'] },
    ],
    knowledge: [
      { key: 'ideal_customer', label: 'Cliente ideal', purpose: 'Criterios de encaje.', minimum: 'researched' },
      { key: 'value_proposition', label: 'Propuesta de valor', purpose: 'Qué se ofrece.', minimum: 'researched' },
      { key: 'business_model', label: 'Modelo de negocio', purpose: 'Precio, alcance y condiciones.', minimum: 'researched' },
    ],
    capabilities: [
      { key: 'account_qualification', label: 'Calificar cuentas', kind: 'activity', status: 'implemented', purpose: 'Puntuar empresas por su web.', activities: ['account_qualification'] },
      { key: 'b2b_intake_original', label: 'Captación original', kind: 'activity', status: 'implemented', purpose: 'Clasificar solicitudes y borradores.', activities: ['b2b_intake_original'] },
      { key: 'web-fetch', label: 'Lectura web', kind: 'extension', status: 'connectable', purpose: 'Leer sitios de cuentas objetivo.' },
      { key: 'crm', label: 'CRM (Avril Data)', kind: 'extension', status: 'implemented', purpose: 'Guardar cuentas y oportunidades en las colecciones del workspace.' },
      { key: 'email_sequencer', label: 'Email', kind: 'integration', status: 'not_connected', purpose: 'Enviar y dar seguimiento.' },
      { key: 'calendar', label: 'Agenda', kind: 'integration', status: 'not_connected', purpose: 'Agendar reuniones.' },
      { key: 'contact_enrichment', label: 'Enriquecimiento de contactos', kind: 'integration', status: 'not_connected', purpose: 'Roles y datos de decisores.' },
      { key: 'proposal_builder', label: 'Generador de propuestas', kind: 'integration', status: 'not_connected', purpose: 'Propuestas comerciales.' },
    ],
    inputs: [
      { key: 'targets', label: 'Dominios/URLs objetivo', purpose: 'Cuentas a calificar.', source: 'human' },
      { key: 'solicitudes', label: 'Solicitudes B2B', purpose: 'Mensajes entrantes.', source: 'default', defaultLabel: '10 solicitudes sintéticas originales', defaultIsSynthetic: true },
      { key: 'sector', label: 'Configuración de sector', purpose: 'Campos obligatorios y criterios.', source: 'default', defaultLabel: 'sector LimpioMax original', defaultIsSynthetic: true },
    ],
    outputs: [
      { key: 'fit_scores', label: 'Fit por cuenta', description: 'Puntuación y razones.' },
      { key: 'missing_data', label: 'Datos faltantes', description: 'Preguntas para completar la solicitud.' },
      { key: 'crm_draft', label: 'CRM draft', description: 'JSON/CSV listo para revisión.' },
    ],
    constraints: [
      'No envía correos ni propuestas.',
      'No cobra ni negocia.',
      'Solo sitios públicos; máximo 20 objetivos.',
      'Con datos sintéticos/defaults no hay resultados empresariales reales.',
    ],
    activities: [
      {
        activity: 'account_qualification',
        label: 'Calificar cuentas',
        purpose: 'Leer sitios y puntuar encaje.',
        knowledge: ['ideal_customer', 'value_proposition'],
        capabilities: ['account_qualification'],
        inputs: ['targets'],
      },
      {
        activity: 'b2b_intake_original',
        label: 'Captación B2B original',
        purpose: 'Clasificar solicitudes y preparar borradores.',
        knowledge: ['ideal_customer', 'value_proposition', 'business_model'],
        capabilities: ['b2b_intake_original'],
        inputs: ['solicitudes', 'sector'],
        supportsDefaults: true,
        defaultDataLabel: 'solicitudes y sector sintéticos originales',
      },
    ],
    dynamicRules: [
      {
        id: 'outbound_accounts',
        label: 'Empresas / cuentas / B2B',
        whenAny: ['empresa', 'empresas', 'cuenta', 'cuentas', 'b2b', 'calificar', 'calificacion', 'calificación'],
        activities: ['account_qualification'],
        addsKnowledge: ['ideal_customer', 'value_proposition'],
        addsInputs: ['targets'],
      },
      {
        id: 'inbound_requests',
        label: 'Solicitudes entrantes',
        whenAny: ['solicitud', 'solicitudes', 'inbound', 'formulario', 'lead b2b'],
        activities: ['b2b_intake_original'],
        addsKnowledge: ['business_model'],
        addsInputs: ['solicitudes'],
      },
    ],
  },

  support: {
    harnessType: 'support',
    version: CONTRACT_VERSION,
    label: 'Soporte',
    mission:
      'Triar reportes reales de clientes, incidencias internas y hallazgos de otros especialistas, priorizarlos, preparar el handoff para desarrollo y vincularlo a una tarea existente, sin tocar producto ni cobros.',
    specialization: 'Soporte y triaje; no vende ni modifica el producto.',
    notResponsible: [
      'Enviar respuestas al cliente.',
      'Reembolsar, cobrar o cambiar planes.',
      'Modificar el producto o la infraestructura.',
      'Prometer plazos o disponibilidad sin evidencia.',
      'Presentar un hallazgo interno como reporte de cliente.',
      'Duplicar una tarea que ya existe para el mismo hallazgo.',
    ],
    domains: [
      { id: 'ticket_triage', label: 'Triaje de tickets', description: 'Clasificar reportes reales de clientes, enmascarar y preparar respuesta.', implemented: 'full', activities: ['support_ticket_triage'], capabilities: ['support_ticket_triage'] },
      { id: 'incident_triage', label: 'Triaje de incidentes', description: 'Agrupar errores reales del tenant.', implemented: 'full', activities: ['incident_triage'], capabilities: ['incident_triage'] },
      { id: 'internal_findings', label: 'Hallazgos internos', description: 'Clasificar hallazgos de otros especialistas y vincularlos a tareas.', implemented: 'partial', activities: ['incident_triage'], capabilities: ['incident_triage'] },
      { id: 'escalation', label: 'Escalamiento', description: 'Handoff a desarrollo y vínculo con la tarea existente.', implemented: 'partial', activities: ['support_ticket_triage', 'incident_triage'], capabilities: ['support_ticket_triage'] },
      { id: 'faq', label: 'Base de conocimiento / FAQ', description: 'Respuestas reutilizables.', implemented: 'partial', activities: ['support_ticket_triage'], capabilities: ['support_ticket_triage'] },
      { id: 'helpdesk', label: 'Helpdesk', description: 'Leer y actualizar tickets en un sistema externo.', implemented: 'none', activities: [], capabilities: ['helpdesk'] },
      { id: 'comms', label: 'Comunicación al cliente', description: 'Enviar respuestas y avisos.', implemented: 'none', activities: [], capabilities: ['customer_comms'] },
      { id: 'billing', label: 'Cobros y reembolsos', description: 'Acciones de facturación.', implemented: 'none', activities: [], capabilities: ['billing'] },
    ],
    knowledge: [
      { key: 'identity', label: 'Identidad', purpose: 'Qué es Avril.', minimum: 'researched' },
      { key: 'products_services', label: 'Productos y servicios', purpose: 'Qué compró el cliente.', minimum: 'researched' },
      { key: 'resources_constraints', label: 'Políticas y restricciones', purpose: 'Qué se puede prometer.', minimum: 'confirmed' },
    ],
    capabilities: [
      { key: 'support_ticket_triage', label: 'Triaje de ticket', kind: 'activity', status: 'implemented', purpose: 'Clasificar y redactar handoff/FAQ.', activities: ['support_ticket_triage'] },
      { key: 'incident_triage', label: 'Triaje de incidentes', kind: 'activity', status: 'implemented', purpose: 'Agrupar errores del tenant.', activities: ['incident_triage'] },
      { key: 'web-fetch', label: 'Lectura web', kind: 'extension', status: 'connectable', purpose: 'Leer documentación o estado público.' },
      { key: 'helpdesk', label: 'Helpdesk', kind: 'integration', status: 'not_connected', purpose: 'Leer/actualizar tickets.' },
      { key: 'customer_comms', label: 'Comunicación al cliente', kind: 'integration', status: 'not_connected', purpose: 'Enviar respuestas.' },
      { key: 'status_page', label: 'Status page', kind: 'integration', status: 'not_connected', purpose: 'Consultar/publicar estado.' },
      { key: 'billing', label: 'Facturación', kind: 'integration', status: 'not_connected', purpose: 'Reembolsos y cobros.' },
    ],
    inputs: [
      { key: 'ticket', label: 'Ticket', purpose: 'SupportTicketRecord anonimizado: ticketId y message obligatorios; objeto o arreglo (máx. 20).', source: 'default', defaultLabel: 'ticket sintético de ejemplo', defaultIsSynthetic: true },
      { key: 'lookbackHours', label: 'Ventana de incidentes', purpose: 'Horas hacia atrás (1–168; por defecto 24).', source: 'default', defaultLabel: '24 horas', defaultIsSynthetic: false },
      { key: 'severity', label: 'Severidad', purpose: 'Filtro por el campo severity del payload del evento (opcional).', source: 'human' },
    ],
    outputs: [
      { key: 'triage', label: 'Triaje', description: 'Categoría, severidad y decisión.' },
      { key: 'handoff', label: 'Handoff', description: 'Contexto para desarrollo o humano.' },
      { key: 'faq_draft', label: 'Borrador de FAQ', description: 'Respuesta propuesta, sin enviar.' },
      { key: 'finding', label: 'Hallazgo clasificado', description: 'Origen (cliente o interno), severidad e impacto.' },
      { key: 'task_link', label: 'Tarea vinculada', description: 'Tarea existente actualizada, no duplicada.' },
    ],
    constraints: [
      'No envía respuestas al cliente.',
      'Enmascara PII y secretos.',
      'No promete disponibilidad, plazos ni reembolsos.',
      'Un ticket sintético no es un ticket real.',
      'Distingue siempre un reporte real de cliente de un hallazgo interno.',
      'Reutiliza las actividades de triaje y las tareas existentes; no crea otro pipeline.',
      'No duplica tareas: busca la existente antes de crear otra.',
    ],
    activities: [
      {
        activity: 'incident_triage',
        label: 'Triar incidentes del tenant',
        purpose: 'Leer eventos y actividades fallidas reales (incidencias internas).',
        knowledge: ['identity', 'products_services'],
        capabilities: ['incident_triage'],
        inputs: ['lookbackHours', 'severity'],
      },
      {
        activity: 'support_ticket_triage',
        label: 'Triar ticket de soporte',
        purpose: 'Clasificar un reporte real de cliente y preparar handoff.',
        knowledge: ['identity', 'products_services', 'resources_constraints'],
        capabilities: ['support_ticket_triage'],
        inputs: ['ticket'],
        supportsDefaults: true,
        defaultDataLabel: 'ticket sintético de ejemplo',
      },
    ],
    dynamicRules: [
      {
        id: 'support_tickets',
        label: 'Tickets / soporte',
        whenAny: ['ticket', 'tickets', 'soporte', 'support', 'queja', 'reclamo', 'ayuda'],
        activities: ['support_ticket_triage'],
        addsKnowledge: ['products_services', 'resources_constraints'],
        addsInputs: ['ticket'],
      },
      {
        id: 'incidents',
        label: 'Incidentes / errores',
        whenAny: ['incidente', 'incidentes', 'caida', 'caída', 'error', 'errores', 'run', 'runs'],
        activities: ['incident_triage'],
        addsKnowledge: ['products_services'],
      },
    ],
  },

  research: {
    harnessType: 'research',
    version: CONTRACT_VERSION,
    label: 'Investigación',
    mission: 'Reduce la incertidumbre con evidencia, comparación y revisión adversarial; no ejecuta la decisión.',
    specialization: 'Investigación basada en evidencia, independiente del dominio.',
    notResponsible: [
      'Operar en vivo, firmar o enviar transacciones.',
      'Emitir decisiones clínicas.',
      'Desplegar cambios.',
      'Comunicarse con terceros.',
      'Ejecutar la recomendación de forma autónoma.',
    ],
    domains: [
      { id: 'planning', label: 'Planificación', description: 'Objetivo, decisión, preguntas y criterios de evidencia.', implemented: 'full', activities: ['research_plan'], capabilities: ['research_plan'] },
      { id: 'evidence', label: 'Evidencia', description: 'Fuentes autorizadas con extractos exactos y claims clasificados.', implemented: 'partial', activities: ['research_evidence'], capabilities: ['source_search', 'web-fetch', 'research_artifacts'] },
      { id: 'analysis', label: 'Análisis comparado', description: 'Opciones comparadas contra los checks del perfil.', implemented: 'full', activities: ['research_analysis'], capabilities: ['research_analysis'] },
      { id: 'review', label: 'Revisión adversarial', description: 'Cada opción atacada; riesgos y huecos registrados.', implemented: 'full', activities: ['research_review'], capabilities: ['research_review'] },
      { id: 'recommendation', label: 'Recomendación', description: 'Decisión acotada pendiente de revisión humana.', implemented: 'full', activities: ['research_recommendation'], capabilities: ['research_recommendation'] },
      { id: 'profiles', label: 'Perfiles de dominio', description: 'Nueve perfiles: ocho integrados y uno Custom por organización.', implemented: 'full', activities: ['research_plan'], capabilities: ['research_profiles'] },
    ],
    knowledge: [
      { key: 'identity', label: 'Identidad', purpose: 'Qué es Avril y qué no es.', minimum: 'researched' },
      { key: 'resources_constraints', label: 'Recursos y restricciones', purpose: 'Límites reales del workspace.', minimum: 'confirmed' },
    ],
    capabilities: [
      { key: 'research_plan', label: 'Plan de investigación', kind: 'activity', status: 'implemented', purpose: 'Definir objetivo, preguntas y criterios.', activities: ['research_plan'] },
      { key: 'research_analysis', label: 'Análisis comparado', kind: 'activity', status: 'implemented', purpose: 'Comparar opciones y checks del perfil.', activities: ['research_analysis'] },
      { key: 'research_review', label: 'Revisión adversarial', kind: 'activity', status: 'implemented', purpose: 'Atacar cada opción.', activities: ['research_review'] },
      { key: 'research_recommendation', label: 'Recomendación', kind: 'activity', status: 'implemented', purpose: 'Decisión pendiente de revisión humana.', activities: ['research_recommendation'] },
      { key: 'source_search', label: 'Búsqueda de fuentes', kind: 'extension', status: 'connectable', purpose: 'Búsqueda autorizada por el host.' },
      { key: 'web-fetch', label: 'Lectura web', kind: 'extension', status: 'connectable', purpose: 'Recuperación de documentos autorizada.' },
      { key: 'research_artifacts', label: 'Artefactos de investigación', kind: 'integration', status: 'connectable', purpose: 'Resolver de artefactos completados de la misma misión.' },
      { key: 'research_profiles', label: 'Perfiles de investigación', kind: 'integration', status: 'implemented', purpose: 'Ocho perfiles integrados y Custom versionado por organización.' },
      { key: 'paid_data_feeds', label: 'Datasets de pago', kind: 'integration', status: 'not_connected', purpose: 'Acceso a datasets de pago; no contratado ni habilitado.' },
    ],
    inputs: [
      { key: 'plan', label: 'Plan', purpose: 'JSON del plan: profile, objective, decision, questions, criteria, constraints, searchQueries.', source: 'human' },
      { key: 'evidence', label: 'Evidencia', purpose: 'JSON de evidencia: previousActivityId, sources y claims.', source: 'human' },
      { key: 'analysis', label: 'Análisis', purpose: 'JSON de análisis: previousActivityId, options y domainChecks.', source: 'human' },
      { key: 'review', label: 'Revisión', purpose: 'JSON de revisión: previousActivityId, findings y limitations.', source: 'human' },
      { key: 'recommendation', label: 'Recomendación', purpose: 'JSON de recomendación: previousActivityId, decision y rationale.', source: 'human' },
    ],
    outputs: [
      { key: 'summary', label: 'Resumen', description: 'Etapa, perfil, modo de evidencia, fuentes y claims.' },
      { key: 'artifact', label: 'Artefacto', description: 'Cadena completa con digest y predecesor.' },
      { key: 'recommendation', label: 'Recomendación', description: 'Decisión pendiente de revisión humana; nunca autoriza ejecución.' },
    ],
    constraints: [
      'No fuentes inventadas ni resúmenes de LLM como evidencia primaria.',
      'Solo resultados completados y autorizados de la misma organización, sesión y misión.',
      'Las fases son ordenadas: cada una exige el artefacto de la anterior.',
      'Un hallazgo o recomendación no autoriza ejecución.',
    ],
    activities: [
      {
        activity: 'research_plan',
        label: 'Plan de investigación',
        purpose: 'Definir objetivo, decisión, preguntas y criterios.',
        knowledge: ['identity', 'resources_constraints'],
        capabilities: ['research_plan'],
        inputs: ['plan'],
      },
      {
        activity: 'research_evidence',
        label: 'Evidencia de investigación',
        purpose: 'Enlazar extractos exactos a fuentes autorizadas.',
        knowledge: ['resources_constraints'],
        capabilities: ['source_search', 'web-fetch', 'research_artifacts'],
        inputs: ['evidence'],
      },
      {
        activity: 'research_analysis',
        label: 'Análisis comparado',
        purpose: 'Comparar opciones contra los checks del perfil.',
        knowledge: ['identity'],
        capabilities: ['research_analysis'],
        inputs: ['analysis'],
      },
      {
        activity: 'research_review',
        label: 'Revisión adversarial',
        purpose: 'Atacar cada opción y registrar riesgos.',
        knowledge: ['identity'],
        capabilities: ['research_review'],
        inputs: ['review'],
      },
      {
        activity: 'research_recommendation',
        label: 'Recomendación',
        purpose: 'Producir una decisión acotada para revisión humana.',
        knowledge: ['identity'],
        capabilities: ['research_recommendation'],
        inputs: ['recommendation'],
      },
    ],
    dynamicRules: [
      {
        id: 'research_investigation',
        label: 'Investigación / comparación',
        whenAny: ['investiga', 'investigar', 'investigación', 'research', 'comparar', 'comparación', 'evidencia', 'analizar', 'due diligence', 'validar'],
        activities: ['research_plan', 'research_evidence', 'research_analysis', 'research_review', 'research_recommendation'],
        addsInputs: ['plan'],
      },
      {
        id: 'research_decision',
        label: 'Decisión con evidencia',
        whenAny: ['decidir', 'decisión', 'recomendación', 'go', 'no go', 'alternativa', 'alternativas', 'riesgo', 'riesgos'],
        activities: ['research_analysis', 'research_review', 'research_recommendation'],
        addsInputs: ['analysis', 'review', 'recommendation'],
      },
    ],
  },
};

export function isHarnessKey(value: unknown): value is HarnessKey {
  return value === 'marketing' || value === 'prospecting' || value === 'b2b' || value === 'support' || value === 'research';
}

export function getHarnessContract(harnessType: HarnessKey): HarnessContract {
  return HARNESS_CONTRACTS[harnessType];
}

export const HARNESS_CONTRACT_LIST: HarnessContract[] = [
  HARNESS_CONTRACTS.marketing,
  HARNESS_CONTRACTS.prospecting,
  HARNESS_CONTRACTS.b2b,
  HARNESS_CONTRACTS.support,
  HARNESS_CONTRACTS.research,
];
