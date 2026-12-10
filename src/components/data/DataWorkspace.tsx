'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Database,
  Layers,
  Plus,
  RefreshCw,
  Search,
  Table2,
  Trash2,
  X,
} from 'lucide-react';
import {
  FIELD_TYPE_LABELS,
  slugifyDataKey,
  type DataField,
  type DataFieldType,
  type DataFilter,
} from '@/convex/lib/dataTypes';
import type {
  DataCollectionDetail as CollectionDetail,
  DataCollectionSummary as CollectionSummary,
  DataMetricRow,
  DataObjectiveRow,
  DataRecordRow,
} from '@/src/lib/dataServer';

type ApiError = { code?: string; message?: string };
type RecordFormState = { mode: 'create' | 'edit'; record?: DataRecordRow } | null;
type RecordEvent = {
  _id: string;
  kind: string;
  actorKind: string;
  actorRef: string;
  sourceKind: string;
  sourceRef: string | null;
  changedFields: string[];
  createdAt: string;
};

const PAGE_SIZE = 25;
const CUSTOM_TYPES = (Object.keys(FIELD_TYPE_LABELS) as DataFieldType[]).filter((type) => type !== 'relation');

async function api<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(path, {
    cache: 'no-store',
    credentials: 'include',
    ...init,
    headers: {
      ...(init?.body ? { 'content-type': 'application/json' } : {}),
      ...(init?.headers ?? {}),
    },
  });
  const body = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: ApiError } & T;
  if (!res.ok || body.ok === false) {
    throw new Error(body.error?.message ?? `No se pudo completar la operación (HTTP ${res.status}).`);
  }
  return body;
}

function formatDate(value: string | null | undefined) {
  if (!value) return '—';
  try {
    return new Date(value).toLocaleString();
  } catch {
    return value;
  }
}

function cn(...values: Array<string | false | null | undefined>) {
  return values.filter(Boolean).join(' ');
}

function Badge({ children, tone = 'neutral' }: { children: React.ReactNode; tone?: 'neutral' | 'mint' | 'step' | 'danger' }) {
  const styles =
    tone === 'mint'
      ? 'border-mint-line bg-mint-soft text-mint-text'
      : tone === 'step'
        ? 'border-step-line bg-step-soft text-step-text'
        : tone === 'danger'
          ? 'border-danger/40 bg-danger/10 text-danger'
          : 'border-border/60 bg-surface/60 text-muted-foreground';
  return <span className={cn('inline-flex items-center rounded-full border px-2 py-0.5 text-[10px]', styles)}>{children}</span>;
}

function Modal({
  title,
  subtitle,
  onClose,
  children,
  wide,
}: {
  title: string;
  subtitle?: string;
  onClose: () => void;
  children: React.ReactNode;
  wide?: boolean;
}) {
  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-black/70 p-4 backdrop-blur-sm">
      <div className={cn('my-8 w-full rounded-2xl border border-border/70 bg-[var(--avril-surface,#0b0d10)] shadow-2xl', wide ? 'max-w-4xl' : 'max-w-2xl')}>
        <div className="flex items-start justify-between gap-4 border-b border-border/60 px-5 py-4">
          <div>
            <h2 className="text-sm font-semibold text-foreground">{title}</h2>
            {subtitle ? <p className="mt-1 text-xs text-muted-foreground">{subtitle}</p> : null}
          </div>
          <button type="button" onClick={onClose} className="rounded-full p-1 text-muted-foreground hover:text-foreground" aria-label="Cerrar">
            <X size={16} />
          </button>
        </div>
        <div className="px-5 py-4">{children}</div>
      </div>
    </div>
  );
}

function FieldLabel({ children, hint }: { children: React.ReactNode; hint?: string }) {
  return (
    <label className="block text-[11px] font-medium text-muted-foreground">
      {children}
      {hint ? <span className="ml-1 font-normal text-muted-foreground/70">{hint}</span> : null}
    </label>
  );
}

const inputClass =
  'mt-1 w-full rounded-lg border border-border/70 bg-surface/60 px-3 py-2 text-xs text-foreground outline-none focus:border-brand/60';

export default function DataWorkspace() {
  const [role, setRole] = useState<string | null>(null);
  const [collections, setCollections] = useState<CollectionSummary[]>([]);
  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  const [detail, setDetail] = useState<CollectionDetail | null>(null);
  const [records, setRecords] = useState<DataRecordRow[]>([]);
  const [total, setTotal] = useState(0);
  const [nextOffset, setNextOffset] = useState<number | null>(null);
  const [offset, setOffset] = useState(0);
  const [metrics, setMetrics] = useState<DataMetricRow[]>([]);
  const [objectives, setObjectives] = useState<DataObjectiveRow[]>([]);
  const [filters, setFilters] = useState<DataFilter[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [reloadToken, setReloadToken] = useState(0);
  const [createOpen, setCreateOpen] = useState(false);
  const [recordForm, setRecordForm] = useState<RecordFormState>(null);
  const [detailRecord, setDetailRecord] = useState<DataRecordRow | null>(null);
  const [detailEvents, setDetailEvents] = useState<RecordEvent[]>([]);
  const [schemaOpen, setSchemaOpen] = useState(false);
  const [filterField, setFilterField] = useState('');
  const [filterOp, setFilterOp] = useState<DataFilter['op']>('eq');
  const [filterValue, setFilterValue] = useState('');

  const loadCollections = useCallback(async (selectKey?: string) => {
    const data = await api<{ collections: CollectionSummary[]; role?: string }>('/api/data/collections');
    setRole(data.role ?? null);
    setCollections(data.collections);
    setSelectedKey((current) => selectKey ?? (current && data.collections.some((row) => row.key === current) ? current : data.collections[0]?.key ?? null));
    return data.collections;
  }, []);

  const loadObjectives = useCallback(async () => {
    const data = await api<{ objectives: DataObjectiveRow[] }>('/api/data/objectives');
    setObjectives(data.objectives);
  }, []);

  const loadCollectionData = useCallback(
    async (key: string, activeFilters: DataFilter[], activeOffset: number) => {
      const params = new URLSearchParams({ collection: key, limit: String(PAGE_SIZE), offset: String(activeOffset) });
      if (activeFilters.length) params.set('filters', JSON.stringify(activeFilters));
      const [detailRes, recordsRes, metricsRes] = await Promise.all([
        api<{ collection: CollectionDetail }>(`/api/data/collections?collection=${encodeURIComponent(key)}`),
        api<{ records: DataRecordRow[]; total: number; nextOffset: number | null }>(`/api/data/records?${params}`),
        api<{ metrics: DataMetricRow[] }>(`/api/data/metrics?collection=${encodeURIComponent(key)}`),
      ]);
      setDetail(detailRes.collection);
      setRecords(recordsRes.records);
      setTotal(recordsRes.total);
      setNextOffset(recordsRes.nextOffset);
      setMetrics(metricsRes.metrics);
    },
    [],
  );

  useEffect(() => {
    let cancelled = false;
    (async () => {
      setLoading(true);
      try {
        await Promise.all([loadCollections(), loadObjectives()]);
      } catch (err) {
        if (!cancelled) setError(err instanceof Error ? err.message : 'No se pudo cargar Data.');
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [loadCollections, loadObjectives]);

  useEffect(() => {
    if (!selectedKey) {
      setDetail(null);
      setRecords([]);
      setMetrics([]);
      return;
    }
    let cancelled = false;
    (async () => {
      try {
        await loadCollectionData(selectedKey, filters, offset);
      } catch (err) {
        if (!cancelled) setError(err instanceof Error ? err.message : 'No se pudo cargar la colección.');
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [selectedKey, filters, offset, reloadToken, loadCollectionData]);

  const refresh = useCallback(async () => {
    setError(null);
    try {
      await loadCollections(selectedKey ?? undefined);
      await loadObjectives();
      setReloadToken((value) => value + 1);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo actualizar.');
    }
  }, [loadCollections, loadObjectives, selectedKey]);

  const applySeed = async (bundle: 'crm' | 'waitlist') => {
    setBusy(`seed:${bundle}`);
    setError(null);
    setNotice(null);
    try {
      const result = await api<{ created: string[]; skipped: string[] }>('/api/data/collections', {
        method: 'POST',
        body: JSON.stringify({ action: 'seed', bundle }),
      });
      const created = result.created;
      await loadCollections(created[0]);
      await loadObjectives();
      setNotice(
        created.length
          ? `Plantilla creada: ${created.join(', ')}${result.skipped.length ? ` · ya existían: ${result.skipped.join(', ')}` : ''}.`
          : `No se creó nada; ya existían: ${result.skipped.join(', ')}.`,
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo sembrar la plantilla.');
    } finally {
      setBusy(null);
    }
  };

  const submitFilter = () => {
    if (!filterField) {
      setFilters([]);
      setOffset(0);
      return;
    }
    let value: unknown = filterValue;
    if (filterOp === 'in') {
      value = filterValue
        .split(',')
        .map((entry) => entry.trim())
        .filter(Boolean);
    }
    setFilters([{ field: filterField, op: filterOp, value }]);
    setOffset(0);
  };

  const clearFilter = () => {
    setFilterField('');
    setFilterValue('');
    setFilters([]);
    setOffset(0);
  };

  const openRecord = async (record: DataRecordRow) => {
    setDetailRecord(record);
    setDetailEvents([]);
    try {
      const data = await api<{ records: DataRecordRow[]; events?: RecordEvent[] }>(
        `/api/data/records?collection=${encodeURIComponent(selectedKey ?? '')}&recordId=${encodeURIComponent(record._id)}&events=1`,
      );
      if (data.records[0]) setDetailRecord(data.records[0]);
      setDetailEvents(data.events ?? []);
    } catch {
      // El detalle ya se muestra; los eventos son un extra.
    }
  };

  const archive = async (record: DataRecordRow) => {
    if (!window.confirm(`¿Archivar "${record.display}"? Se conserva en historial, pero deja de aparecer en consultas.`)) return;
    setBusy('archive');
    setError(null);
    try {
      await api('/api/data/records', {
        method: 'POST',
        body: JSON.stringify({ action: 'archive', recordId: record._id }),
      });
      setDetailRecord(null);
      setNotice('Registro archivado.');
      await refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo archivar.');
    } finally {
      setBusy(null);
    }
  };

  const purge = async () => {
    if (!detail) return;
    if (!window.confirm(`¿Purgar registros de "${detail.name}" con más de ${detail.retentionDays} días? Esta acción borra datos.`)) return;
    setBusy('purge');
    setError(null);
    try {
      const result = await api<{ purged: Array<{ collectionKey: string; count: number }> }>('/api/data/purge', {
        method: 'POST',
        body: JSON.stringify({ collectionKey: detail.key }),
      });
      const count = result.purged.reduce((sum, row) => sum + row.count, 0);
      setNotice(count ? `Purgados ${count} registro(s).` : 'No había registros vencidos.');
      await refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo purgar.');
    } finally {
      setBusy(null);
    }
  };

  const canWrite = role === 'operator' || role === 'admin' || role === 'owner';
  const canAdmin = role === 'admin' || role === 'owner';

  const filterableFields = useMemo(() => {
    if (!detail) return [];
    return [
      ...detail.fields.filter((field) => field.indexed).map((field) => ({ key: field.key, label: field.label, field })),
      { key: '$createdAt', label: 'Creado (fecha)', field: null },
    ];
  }, [detail]);

  if (loading && !collections.length) {
    return (
      <div className="flex min-h-[40vh] items-center justify-center text-sm text-muted-foreground">
        Cargando datos del workspace…
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-7xl space-y-4">
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="flex items-center gap-2">
            <Database size={18} className="text-brand" />
            <h1 className="text-lg font-semibold text-foreground">Datos</h1>
            <Badge tone="step">P1 · vertical</Badge>
          </div>
          <p className="mt-1 max-w-3xl text-xs text-muted-foreground">
            Colecciones compartidas por el workspace. Los agentes descubren el esquema bajo demanda, escriben con dedup
            y procedencia, y las métricas se calculan en servidor.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => void refresh()}
            className="inline-flex items-center gap-1.5 rounded-full border border-border/70 bg-surface/60 px-3 py-1.5 text-xs text-muted-foreground hover:text-foreground"
          >
            <RefreshCw size={13} /> Actualizar
          </button>
          {canAdmin ? (
            <button
              type="button"
              onClick={() => setCreateOpen(true)}
              className="inline-flex items-center gap-1.5 rounded-full border border-brand/40 bg-brand/10 px-3 py-1.5 text-xs text-brand hover:bg-brand/15"
            >
              <Plus size={13} /> Nueva colección
            </button>
          ) : null}
        </div>
      </header>

      {error ? (
        <div className="flex items-start gap-2 rounded-xl border border-danger/40 bg-danger/10 px-3 py-2 text-xs text-danger">
          <AlertTriangle size={14} className="mt-0.5 shrink-0" />
          <span>{error}</span>
          <button type="button" className="ml-auto text-danger/70 hover:text-danger" onClick={() => setError(null)}>
            <X size={13} />
          </button>
        </div>
      ) : null}
      {notice ? (
        <div className="flex items-start gap-2 rounded-xl border border-mint-line bg-mint-soft px-3 py-2 text-xs text-mint-text">
          <CheckCircle2 size={14} className="mt-0.5 shrink-0" />
          <span>{notice}</span>
          <button type="button" className="ml-auto text-mint-text/70 hover:text-mint-text" onClick={() => setNotice(null)}>
            <X size={13} />
          </button>
        </div>
      ) : null}

      {!collections.length ? (
        <section className="rounded-2xl border border-border/60 bg-surface/40 p-6">
          <div className="mx-auto max-w-2xl text-center">
            <Layers size={28} className="mx-auto text-brand" />
            <h2 className="mt-3 text-sm font-semibold text-foreground">Tu workspace aún no tiene datos</h2>
            <p className="mt-1 text-xs text-muted-foreground">
              Empieza con el CRM (companies, contacts, deals, interactions), la waitlist, o una colección propia.
              La estructura la aprueba un admin; los agentes pueden proponerla.
            </p>
          </div>
          {canAdmin ? (
          <div className="mt-5 grid gap-3 sm:grid-cols-3">
            <button
              type="button"
              onClick={() => void applySeed('crm')}
              disabled={busy === 'seed:crm'}
              className="rounded-xl border border-brand/40 bg-brand/10 px-4 py-3 text-left text-xs text-brand hover:bg-brand/15 disabled:opacity-50"
            >
              <p className="font-semibold">Crear CRM</p>
              <p className="mt-1 text-[11px] text-brand/80">companies · contacts · deals · interactions</p>
            </button>
            <button
              type="button"
              onClick={() => void applySeed('waitlist')}
              disabled={busy === 'seed:waitlist'}
              className="rounded-xl border border-mint-line bg-mint-soft px-4 py-3 text-left text-xs text-mint-text hover:brightness-110 disabled:opacity-50"
            >
              <p className="font-semibold">Crear waitlist</p>
              <p className="mt-1 text-[11px] text-mint-text/80">email único · estado · consentimiento</p>
            </button>
            <button
              type="button"
              onClick={() => setCreateOpen(true)}
              className="rounded-xl border border-border/60 bg-surface/60 px-4 py-3 text-left text-xs text-muted-foreground hover:text-foreground"
            >
              <p className="font-semibold text-foreground">Colección propia</p>
              <p className="mt-1 text-[11px]">define campos y tipos desde cero</p>
            </button>
          </div>
          ) : (
            <p className="mt-4 text-center text-xs text-muted-foreground">
              Pide a un admin que cree la primera colección.
            </p>
          )}
        </section>
      ) : (
        <div className="grid gap-4 lg:grid-cols-[240px_minmax(0,1fr)]">
          <aside className="space-y-2">
            <div className="rounded-xl border border-border/60 bg-surface/40 p-2">
              <p className="px-2 py-1 text-[10px] uppercase tracking-[0.14em] text-muted-foreground">Colecciones</p>
              <div className="space-y-1">
                {collections.map((collection) => (
                  <button
                    key={collection.key}
                    type="button"
                    onClick={() => {
                      setSelectedKey(collection.key);
                      setOffset(0);
                      setFilters([]);
                      setFilterField('');
                      setFilterValue('');
                      setDetailRecord(null);
                    }}
                    className={cn(
                      'w-full rounded-lg px-2 py-2 text-left text-xs transition',
                      selectedKey === collection.key
                        ? 'bg-brand/15 text-brand'
                        : 'text-muted-foreground hover:bg-surface/70 hover:text-foreground',
                    )}
                  >
                    <span className="flex items-center justify-between gap-2">
                      <span className="truncate font-medium">{collection.name}</span>
                      <span className="text-[10px]">{collection.recordCount}</span>
                    </span>
                    <span className="mt-0.5 block truncate font-mono text-[10px] text-muted-foreground/80">{collection.key}</span>
                  </button>
                ))}
              </div>
            </div>
            {canAdmin ? (
            <div className="rounded-xl border border-border/60 bg-surface/40 p-3 text-[11px] text-muted-foreground">
              <p className="font-medium text-foreground">Plantillas</p>
              <div className="mt-2 flex flex-col gap-1.5">
                <button type="button" onClick={() => void applySeed('crm')} disabled={Boolean(busy)} className="text-left text-brand hover:underline disabled:opacity-50">
                  Sembrar CRM
                </button>
                <button type="button" onClick={() => void applySeed('waitlist')} disabled={Boolean(busy)} className="text-left text-mint-text hover:underline disabled:opacity-50">
                  Sembrar waitlist
                </button>
              </div>
            </div>
            ) : null}
          </aside>

          <section className="min-w-0 space-y-4">
            {detail ? (
              <>
                <div className="rounded-2xl border border-border/60 bg-surface/40 p-4">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div>
                      <div className="flex flex-wrap items-center gap-2">
                        <Table2 size={16} className="text-brand" />
                        <h2 className="text-sm font-semibold text-foreground">{detail.name}</h2>
                        <Badge>{detail.key}</Badge>
                        <Badge tone={detail.agentAccess === 'read_write' ? 'mint' : detail.agentAccess === 'none' ? 'danger' : 'neutral'}>
                          agente: {detail.agentAccess}
                        </Badge>
                        {detail.dedup ? <Badge tone="step">dedup {detail.dedup.fields.join(', ')}</Badge> : null}
                      </div>
                      <p className="mt-1 text-xs text-muted-foreground">
                        {detail.description ?? 'Sin descripción.'} · {detail.recordCount} activo(s)
                        {detail.retentionDays ? ` · retención ${detail.retentionDays} días` : ' · sin retención'}
                      </p>
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      <button
                        type="button"
                        onClick={() => setSchemaOpen((value) => !value)}
                        className="rounded-full border border-border/70 px-2.5 py-1 text-[11px] text-muted-foreground hover:text-foreground"
                      >
                        {schemaOpen ? 'Ocultar esquema' : 'Esquema'}
                      </button>
                      {detail.retentionDays && canAdmin ? (
                        <button
                          type="button"
                          onClick={() => void purge()}
                          disabled={busy === 'purge'}
                          className="inline-flex items-center gap-1 rounded-full border border-danger/40 px-2.5 py-1 text-[11px] text-danger hover:bg-danger/10 disabled:opacity-50"
                        >
                          <Trash2 size={11} /> Purgar vencidos
                        </button>
                      ) : null}
                      {canWrite ? (
                        <button
                          type="button"
                          onClick={() => setRecordForm({ mode: 'create' })}
                          className="inline-flex items-center gap-1 rounded-full border border-brand/40 bg-brand/10 px-2.5 py-1 text-[11px] text-brand hover:bg-brand/15"
                        >
                          <Plus size={11} /> Registro
                        </button>
                      ) : null}
                    </div>
                  </div>

                  {schemaOpen ? (
                    <div className="mt-3 overflow-x-auto rounded-lg border border-border/60">
                      <table className="w-full text-left text-[11px]">
                        <thead className="bg-surface/70 text-muted-foreground">
                          <tr>
                            <th className="px-2 py-1.5 font-medium">Campo</th>
                            <th className="px-2 py-1.5 font-medium">Tipo</th>
                            <th className="px-2 py-1.5 font-medium">Req.</th>
                            <th className="px-2 py-1.5 font-medium">Indexado</th>
                            <th className="px-2 py-1.5 font-medium">Detalle</th>
                          </tr>
                        </thead>
                        <tbody>
                          {detail.fields.map((field) => (
                            <tr key={field.key} className="border-t border-border/50">
                              <td className="px-2 py-1.5 font-mono text-foreground">{field.key}</td>
                              <td className="px-2 py-1.5 text-muted-foreground">{FIELD_TYPE_LABELS[field.type] ?? field.type}</td>
                              <td className="px-2 py-1.5">{field.required ? 'sí' : '—'}</td>
                              <td className="px-2 py-1.5">{field.indexed ? 'sí' : '—'}</td>
                              <td className="px-2 py-1.5 text-muted-foreground">
                                {field.relation?.targetKey ? `→ ${field.relation.targetKey}` : null}
                                {field.options?.length ? `opciones: ${field.options.map((option) => option.key).join(', ')}` : null}
                                {field.currency ? ` · ${field.currency}` : null}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  ) : null}
                </div>

                <div className="rounded-2xl border border-border/60 bg-surface/40 p-3">
                  <div className="flex flex-wrap items-end gap-2">
                    <div className="min-w-[180px] flex-1">
                      <FieldLabel>Filtro</FieldLabel>
                      <select
                        value={filterField}
                        onChange={(event) => {
                          setFilterField(event.target.value);
                          const def = filterableFields.find((entry) => entry.key === event.target.value)?.field;
                          if (def?.type === 'select') setFilterValue(def.options?.[0]?.key ?? '');
                        }}
                        className={inputClass}
                      >
                        <option value="">Sin filtro</option>
                        {filterableFields.map((entry) => (
                          <option key={entry.key} value={entry.key}>
                            {entry.label}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div className="w-28">
                      <FieldLabel>Operador</FieldLabel>
                      <select value={filterOp} onChange={(event) => setFilterOp(event.target.value as DataFilter['op'])} className={inputClass}>
                        <option value="eq">igual</option>
                        <option value="in">en lista</option>
                        <option value="prefix">empieza por</option>
                        <option value="gte">≥</option>
                        <option value="lte">≤</option>
                      </select>
                    </div>
                    <div className="min-w-[150px] flex-1">
                      <FieldLabel>Valor</FieldLabel>
                      {(() => {
                        const def = filterableFields.find((entry) => entry.key === filterField)?.field;
                        if (def?.type === 'select' && filterOp !== 'in') {
                          return (
                            <select value={filterValue} onChange={(event) => setFilterValue(event.target.value)} className={inputClass}>
                              <option value="">—</option>
                              {def.options?.map((option) => (
                                <option key={option.key} value={option.key}>
                                  {option.label}
                                </option>
                              ))}
                            </select>
                          );
                        }
                        return (
                          <input
                            value={filterValue}
                            onChange={(event) => setFilterValue(event.target.value)}
                            placeholder={filterOp === 'in' ? 'valor1, valor2' : 'valor'}
                            className={inputClass}
                          />
                        );
                      })()}
                    </div>
                    <button
                      type="button"
                      onClick={submitFilter}
                      className="inline-flex items-center gap-1 rounded-full border border-brand/40 bg-brand/10 px-3 py-1.5 text-[11px] text-brand hover:bg-brand/15"
                    >
                      <Search size={11} /> Aplicar
                    </button>
                    {filters.length ? (
                      <button type="button" onClick={clearFilter} className="rounded-full border border-border/70 px-3 py-1.5 text-[11px] text-muted-foreground hover:text-foreground">
                        Limpiar
                      </button>
                    ) : null}
                  </div>
                  <p className="mt-2 text-[10px] text-muted-foreground">
                    Solo campos indexados. Un filtro no indexado se rechaza para no aparentar resultados incompletos.
                  </p>
                </div>

                <div className="overflow-hidden rounded-2xl border border-border/60 bg-surface/40">
                  <div className="flex items-center justify-between gap-2 border-b border-border/60 px-3 py-2 text-[11px] text-muted-foreground">
                    <span>
                      {total} registro(s) · página {Math.floor(offset / PAGE_SIZE) + 1}
                    </span>
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        disabled={offset === 0}
                        onClick={() => setOffset(Math.max(0, offset - PAGE_SIZE))}
                        className="rounded-full border border-border/70 p-1 disabled:opacity-40"
                        aria-label="Anterior"
                      >
                        <ChevronLeft size={13} />
                      </button>
                      <button
                        type="button"
                        disabled={nextOffset === null}
                        onClick={() => setOffset(nextOffset ?? offset)}
                        className="rounded-full border border-border/70 p-1 disabled:opacity-40"
                        aria-label="Siguiente"
                      >
                        <ChevronRight size={13} />
                      </button>
                    </div>
                  </div>
                  {records.length ? (
                    <div className="overflow-x-auto">
                      <table className="w-full text-left text-xs">
                        <thead className="bg-surface/70 text-[10px] uppercase tracking-wide text-muted-foreground">
                          <tr>
                            {(detail ? [detail.displayField, ...detail.fields.filter((field) => field.key !== detail.displayField).slice(0, 4).map((field) => field.key)] : []).map(
                              (key) => (
                                <th key={key} className="px-3 py-2 font-medium">
                                  {detail?.fields.find((field) => field.key === key)?.label ?? key}
                                </th>
                              ),
                            )}
                            <th className="px-3 py-2 font-medium">Actualizado</th>
                          </tr>
                        </thead>
                        <tbody>
                          {records.map((record) => (
                            <tr
                              key={record._id}
                              onClick={() => void openRecord(record)}
                              className="cursor-pointer border-t border-border/50 hover:bg-surface/70"
                            >
                              {detail
                                ? [detail.displayField, ...detail.fields.filter((field) => field.key !== detail.displayField).slice(0, 4).map((field) => field.key)].map(
                                    (key) => (
                                      <td key={key} className="max-w-[220px] truncate px-3 py-2 text-muted-foreground">
                                        {renderCell(record, detail.fields.find((field) => field.key === key))}
                                      </td>
                                    ),
                                  )
                                : null}
                              <td className="px-3 py-2 text-[10px] text-muted-foreground">{formatDate(record.updatedAt)}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  ) : (
                    <div className="px-4 py-8 text-center text-xs text-muted-foreground">
                      {filters.length ? 'No hay registros para ese filtro.' : 'Aún no hay registros. Crea el primero o pídeselo a un agente.'}
                    </div>
                  )}
                </div>

                <MetricPanel
                  collection={detail}
                  metrics={metrics}
                  objectives={objectives}
                  canAdmin={canAdmin}
                  canWrite={canWrite}
                  onChanged={() => void refresh()}
                  onError={setError}
                  onNotice={setNotice}
                />
              </>
            ) : (
              <div className="rounded-2xl border border-border/60 bg-surface/40 p-8 text-center text-sm text-muted-foreground">
                Selecciona una colección.
              </div>
            )}
          </section>
        </div>
      )}

      {createOpen ? (
        <CreateCollectionModal
          onClose={() => setCreateOpen(false)}
          onSeed={async (bundle) => {
            setCreateOpen(false);
            await applySeed(bundle);
          }}
          onCreated={async (key) => {
            setCreateOpen(false);
            await loadCollections(key);
            await loadObjectives();
            setNotice(`Colección ${key} creada.`);
          }}
          onError={setError}
        />
      ) : null}

      {recordForm && detail ? (
        <RecordFormModal
          collection={detail}
          state={recordForm}
          onClose={() => setRecordForm(null)}
          onSaved={async (message) => {
            setRecordForm(null);
            setNotice(message);
            await refresh();
          }}
          onError={setError}
        />
      ) : null}

      {detailRecord && detail ? (
        <RecordDetailModal
          collection={detail}
          record={detailRecord}
          events={detailEvents}
          busy={busy}
          canWrite={canWrite}
          onClose={() => setDetailRecord(null)}
          onEdit={() => {
            setRecordForm({ mode: 'edit', record: detailRecord });
            setDetailRecord(null);
          }}
          onArchive={() => void archive(detailRecord)}
        />
      ) : null}
    </div>
  );
}

function renderCell(record: DataRecordRow, field?: DataField) {
  if (!field) return '—';
  const value = record.values[field.key];
  if (value === null || value === undefined || value === '') return '—';
  if (field.type === 'relation') {
    const ids = Array.isArray(value) ? value : [value];
    return ids.map((id) => record.relationLabels?.[field.key]?.[String(id)] ?? String(id)).join(', ');
  }
  if (field.type === 'boolean') return value ? 'Sí' : 'No';
  if (field.type === 'currency') return `${field.currency ?? 'MXN'} ${Number(value).toLocaleString()}`;
  if (field.type === 'datetime' || field.type === 'date') return formatDate(String(value));
  if (Array.isArray(value)) return value.join(', ');
  return String(value);
}

/* ------------------------------------------------------------------ */
/* Record form                                                         */
/* ------------------------------------------------------------------ */

function RecordFormModal({
  collection,
  state,
  onClose,
  onSaved,
  onError,
}: {
  collection: CollectionDetail;
  state: NonNullable<RecordFormState>;
  onClose: () => void;
  onSaved: (message: string) => Promise<void>;
  onError: (message: string | null) => void;
}) {
  const [values, setValues] = useState<Record<string, unknown>>(() => ({ ...(state.record?.values ?? {}) }));
  const [relationOptions, setRelationOptions] = useState<Record<string, Array<{ id: string; label: string }>>>({});
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const relationFields = collection.fields.filter((field) => field.type === 'relation' && field.relation?.targetKey);
      const entries = await Promise.all(
        relationFields.map(async (field) => {
          try {
            const data = await api<{ records: DataRecordRow[] }>(
              `/api/data/records?collection=${encodeURIComponent(field.relation?.targetKey ?? '')}&limit=50`,
            );
            return [field.key, data.records.map((record) => ({ id: record._id, label: record.display }))] as const;
          } catch {
            return [field.key, []] as const;
          }
        }),
      );
      if (!cancelled) setRelationOptions(Object.fromEntries(entries));
    })();
    return () => {
      cancelled = true;
    };
  }, [collection]);

  const setValue = (key: string, value: unknown) => setValues((current) => ({ ...current, [key]: value }));

  const submit = async () => {
    setBusy(true);
    onError(null);
    try {
      const payload: Record<string, unknown> = {};
      for (const field of collection.fields) {
        if (!(field.key in values)) continue;
        const value = values[field.key];
        if (value === '' || value === undefined) continue;
        if (field.type === 'number' || field.type === 'currency') {
          const numeric = Number(value);
          if (!Number.isFinite(numeric)) throw new Error(`"${field.label}" debe ser numérico.`);
          payload[field.key] = numeric;
        } else if (field.type === 'datetime') {
          const parsed = new Date(String(value));
          if (Number.isNaN(parsed.getTime())) throw new Error(`"${field.label}" debe ser una fecha válida.`);
          payload[field.key] = parsed.toISOString();
        } else {
          payload[field.key] = value;
        }
      }
      if (state.mode === 'edit' && state.record) {
        await api('/api/data/records', {
          method: 'POST',
          body: JSON.stringify({
            action: 'update',
            recordId: state.record._id,
            values: payload,
            expectedVersion: state.record.version,
          }),
        });
        await onSaved('Registro actualizado.');
      } else {
        const result = await api<{ result: { created: boolean; merged: boolean; recordId: string } }>('/api/data/records', {
          method: 'POST',
          body: JSON.stringify({ action: 'upsert', collection: collection.key, values: payload, mode: 'create' }),
        });
        await onSaved(result.result.created ? 'Registro creado.' : result.result.merged ? 'Registro existente actualizado por dedup.' : 'Registro guardado.');
      }
    } catch (err) {
      onError(err instanceof Error ? err.message : 'No se pudo guardar el registro.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      title={state.mode === 'edit' ? `Editar ${state.record?.display ?? 'registro'}` : `Nuevo registro en ${collection.name}`}
      subtitle="Los campos y tipos vienen del esquema de la colección. El servidor revalida todo."
      onClose={onClose}
      wide
    >
      <div className="grid gap-3 sm:grid-cols-2">
        {collection.fields.map((field) => {
          const value = values[field.key];
          if (field.type === 'longtext') {
            return (
              <div key={field.key} className="sm:col-span-2">
                <FieldLabel hint={field.required ? '(requerido)' : undefined}>{field.label}</FieldLabel>
                <textarea
                  value={typeof value === 'string' ? value : ''}
                  onChange={(event) => setValue(field.key, event.target.value)}
                  rows={3}
                  className={inputClass}
                />
              </div>
            );
          }
          if (field.type === 'boolean') {
            return (
              <label key={field.key} className="flex items-center gap-2 rounded-lg border border-border/60 px-3 py-2 text-xs text-muted-foreground">
                <input
                  type="checkbox"
                  checked={value === true}
                  onChange={(event) => setValue(field.key, event.target.checked)}
                  className="h-3.5 w-3.5"
                />
                {field.label}
              </label>
            );
          }
          if (field.type === 'select') {
            return (
              <div key={field.key}>
                <FieldLabel hint={field.required ? '(requerido)' : undefined}>{field.label}</FieldLabel>
                <select value={typeof value === 'string' ? value : ''} onChange={(event) => setValue(field.key, event.target.value)} className={inputClass}>
                  <option value="">—</option>
                  {field.options?.map((option) => (
                    <option key={option.key} value={option.key}>
                      {option.label}
                    </option>
                  ))}
                </select>
              </div>
            );
          }
          if (field.type === 'multiselect') {
            const selected = Array.isArray(value) ? value.map(String) : [];
            return (
              <div key={field.key}>
                <FieldLabel>{field.label}</FieldLabel>
                <div className="mt-1 flex flex-wrap gap-2 rounded-lg border border-border/60 px-2 py-2">
                  {field.options?.map((option) => {
                    const checked = selected.includes(option.key);
                    return (
                      <label key={option.key} className="flex items-center gap-1 text-[11px] text-muted-foreground">
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={(event) => {
                            const next = event.target.checked
                              ? [...selected, option.key]
                              : selected.filter((entry) => entry !== option.key);
                            setValue(field.key, next);
                          }}
                          className="h-3.5 w-3.5"
                        />
                        {option.label}
                      </label>
                    );
                  })}
                </div>
              </div>
            );
          }
          if (field.type === 'relation') {
            const options = relationOptions[field.key] ?? [];
            const isMany = field.relation?.cardinality === 'many';
            const current = isMany ? (Array.isArray(value) ? value.map(String) : []) : typeof value === 'string' ? value : '';
            return (
              <div key={field.key}>
                <FieldLabel hint={field.relation?.targetKey ? `→ ${field.relation.targetKey}` : undefined}>{field.label}</FieldLabel>
                {isMany ? (
                  <select
                    multiple
                    value={current as string[]}
                    onChange={(event) => setValue(field.key, Array.from(event.target.selectedOptions).map((option) => option.value))}
                    className={cn(inputClass, 'min-h-[80px]')}
                  >
                    {options.map((option) => (
                      <option key={option.id} value={option.id}>
                        {option.label}
                      </option>
                    ))}
                  </select>
                ) : (
                  <select value={current as string} onChange={(event) => setValue(field.key, event.target.value)} className={inputClass}>
                    <option value="">—</option>
                    {options.map((option) => (
                      <option key={option.id} value={option.id}>
                        {option.label}
                      </option>
                    ))}
                  </select>
                )}
              </div>
            );
          }
          const inputType =
            field.type === 'email'
              ? 'email'
              : field.type === 'url'
                ? 'url'
                : field.type === 'date'
                  ? 'date'
                  : field.type === 'datetime'
                    ? 'datetime-local'
                    : field.type === 'number' || field.type === 'currency'
                      ? 'number'
                      : 'text';
          const displayValue =
            field.type === 'datetime' && typeof value === 'string' && value
              ? new Date(value).toISOString().slice(0, 16)
              : value === null || value === undefined
                ? ''
                : String(value);
          return (
            <div key={field.key}>
              <FieldLabel hint={field.required ? '(requerido)' : undefined}>{field.label}</FieldLabel>
              <input
                type={inputType}
                value={displayValue}
                onChange={(event) => setValue(field.key, event.target.value)}
                className={inputClass}
                step={field.type === 'currency' ? '0.01' : undefined}
              />
            </div>
          );
        })}
      </div>
      <div className="mt-4 flex items-center justify-between gap-2">
        <p className="text-[10px] text-muted-foreground">
          No introduzcas datos sensibles (salud, financieros, credenciales). Esta versión no los protege de forma especial.
        </p>
        <div className="flex gap-2">
          <button type="button" onClick={onClose} className="rounded-full border border-border/70 px-3 py-1.5 text-xs text-muted-foreground hover:text-foreground">
            Cancelar
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() => void submit()}
            className="rounded-full border border-brand/40 bg-brand/10 px-3 py-1.5 text-xs text-brand hover:bg-brand/15 disabled:opacity-50"
          >
            {busy ? 'Guardando…' : state.mode === 'edit' ? 'Guardar cambios' : 'Crear registro'}
          </button>
        </div>
      </div>
    </Modal>
  );
}

/* ------------------------------------------------------------------ */
/* Record detail                                                       */
/* ------------------------------------------------------------------ */

function RecordDetailModal({
  collection,
  record,
  events,
  busy,
  canWrite,
  onClose,
  onEdit,
  onArchive,
}: {
  collection: CollectionDetail;
  record: DataRecordRow;
  events: RecordEvent[];
  busy: string | null;
  canWrite: boolean;
  onClose: () => void;
  onEdit: () => void;
  onArchive: () => void;
}) {
  return (
    <Modal title={record.display} subtitle={`${collection.name} · ${record._id}`} onClose={onClose} wide>
      <div className="grid gap-4 md:grid-cols-2">
        <div className="space-y-2">
          <p className="text-[10px] uppercase tracking-[0.14em] text-muted-foreground">Valores</p>
          <dl className="divide-y divide-border/50 rounded-lg border border-border/60">
            {collection.fields.map((field) => (
              <div key={field.key} className="flex items-start justify-between gap-3 px-3 py-1.5 text-[11px]">
                <dt className="text-muted-foreground">{field.label}</dt>
                <dd className="max-w-[60%] break-words text-right text-foreground">{renderCell(record, field)}</dd>
              </div>
            ))}
          </dl>
          <div className="rounded-lg border border-border/60 px-3 py-2 text-[10px] text-muted-foreground">
            <p>
              Fuente: <span className="text-foreground">{record.source.kind}</span>
              {record.source.agentKey ? ` · agente ${record.source.agentKey}` : ''}
              {record.source.ref ? ` · ref ${record.source.ref}` : ''}
            </p>
            <p className="mt-1">
              Creado {formatDate(record.createdAt)} · actualizado {formatDate(record.updatedAt)} · v{record.version}
            </p>
          </div>
        </div>
        <div className="space-y-2">
          <p className="text-[10px] uppercase tracking-[0.14em] text-muted-foreground">Trazabilidad</p>
          <div className="max-h-[340px] space-y-1.5 overflow-y-auto rounded-lg border border-border/60 p-2">
            {events.length ? (
              events.map((event) => (
                <div key={event._id} className="rounded-md border border-border/50 px-2 py-1.5 text-[10px] text-muted-foreground">
                  <p className="flex flex-wrap items-center gap-1">
                    <span className="font-mono text-foreground">{event.kind}</span>
                    <span>· {event.actorKind}</span>
                    <span className="truncate">{event.actorRef}</span>
                  </p>
                  <p className="mt-0.5">
                    {event.sourceKind}
                    {event.sourceRef ? ` · ${event.sourceRef}` : ''} · {formatDate(event.createdAt)}
                  </p>
                  {event.changedFields.length ? (
                    <p className="mt-0.5 font-mono text-[9px] text-muted-foreground/80">cambios: {event.changedFields.join(', ')}</p>
                  ) : null}
                </div>
              ))
            ) : (
              <p className="px-1 py-2 text-[10px] text-muted-foreground">Sin eventos visibles.</p>
            )}
          </div>
        </div>
      </div>
      <div className="mt-4 flex items-center justify-end gap-2">
        <button type="button" onClick={onClose} className="rounded-full border border-border/70 px-3 py-1.5 text-xs text-muted-foreground hover:text-foreground">
          Cerrar
        </button>
        {canWrite ? (
          <button
            type="button"
            onClick={onArchive}
            disabled={busy === 'archive'}
            className="inline-flex items-center gap-1 rounded-full border border-danger/40 px-3 py-1.5 text-xs text-danger hover:bg-danger/10 disabled:opacity-50"
          >
            <Trash2 size={11} /> Archivar
          </button>
        ) : null}
        {canWrite ? (
          <button type="button" onClick={onEdit} className="rounded-full border border-brand/40 bg-brand/10 px-3 py-1.5 text-xs text-brand hover:bg-brand/15">
            Editar
          </button>
        ) : null}
      </div>
    </Modal>
  );
}

/* ------------------------------------------------------------------ */
/* Metrics                                                             */
/* ------------------------------------------------------------------ */

function MetricPanel({
  collection,
  metrics,
  objectives,
  canAdmin,
  canWrite,
  onChanged,
  onError,
  onNotice,
}: {
  collection: CollectionDetail;
  metrics: DataMetricRow[];
  objectives: DataObjectiveRow[];
  canAdmin: boolean;
  canWrite: boolean;
  onChanged: () => void;
  onError: (message: string | null) => void;
  onNotice: (message: string | null) => void;
}) {
  const [open, setOpen] = useState(false);
  const [objectiveId, setObjectiveId] = useState('');
  const [op, setOp] = useState<'count' | 'sum' | 'avg' | 'min' | 'max'>('count');
  const [fieldKey, setFieldKey] = useState('');
  const [filterField, setFilterField] = useState('');
  const [filterValue, setFilterValue] = useState('');
  const [busy, setBusy] = useState<string | null>(null);

  useEffect(() => {
    setOpen(false);
    setObjectiveId('');
    setFilterField('');
    setFilterValue('');
    setFieldKey('');
    setOp('count');
  }, [collection.key]);

  const numericFields = collection.fields.filter((field) => field.indexed && (field.type === 'number' || field.type === 'currency'));
  const filterFields = collection.fields.filter((field) => field.indexed);
  const availableObjectives = objectives.filter((objective) => !objective.metricKey);
  const selectedObjective = objectives.find((objective) => objective.objectiveId === objectiveId);

  useEffect(() => {
    if (!objectiveId && availableObjectives[0]) setObjectiveId(availableObjectives[0].objectiveId);
  }, [availableObjectives, objectiveId]);

  const create = async () => {
    if (!selectedObjective) {
      onError('Elige un objetivo sin métrica vinculada.');
      return;
    }
    setBusy('create');
    onError(null);
    try {
      const filters: DataFilter[] = filterField && filterValue
        ? [{ field: filterField, op: 'eq', value: filterValue }]
        : [];
      const suffix = selectedObjective.objectiveId.slice(-4);
      const key = slugifyDataKey(`${collection.key}_${op}_${suffix}`);
      const name = `${collection.name} · ${op === 'count' ? 'conteo' : op}`;
      const result = await api<{ result: { value: number; asOf: string } }>('/api/data/metrics', {
        method: 'POST',
        body: JSON.stringify({
          action: 'create',
          collection: collection.key,
          key,
          name,
          unit: selectedObjective.unit,
          op,
          ...(op !== 'count' && fieldKey ? { fieldKey } : {}),
          ...(filters.length ? { filters } : {}),
          objectiveId: selectedObjective.objectiveId,
        }),
      });
      onNotice(`Métrica vinculada. Valor actual: ${result.result.value} ${selectedObjective.unit}.`);
      setOpen(false);
      onChanged();
    } catch (err) {
      onError(err instanceof Error ? err.message : 'No se pudo crear la métrica.');
    } finally {
      setBusy(null);
    }
  };

  const measure = async (metric: DataMetricRow) => {
    setBusy(`measure:${metric.key}`);
    onError(null);
    try {
      const result = await api<{ result: { value: number } }>('/api/data/metrics', {
        method: 'POST',
        body: JSON.stringify({ action: 'measure', objectiveId: metric.objectiveId }),
      });
      onNotice(`Objetivo medido: ${result.result.value} ${metric.unit}.`);
      onChanged();
    } catch (err) {
      onError(err instanceof Error ? err.message : 'No se pudo medir.');
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="rounded-2xl border border-border/60 bg-surface/40 p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="text-xs font-semibold text-foreground">Métricas y objetivos</h3>
          <p className="text-[11px] text-muted-foreground">Agregaciones deterministas; el valor se registra como medición del objetivo.</p>
        </div>
        {canAdmin ? (
          <button
            type="button"
            onClick={() => setOpen((value) => !value)}
            className="rounded-full border border-border/70 px-3 py-1.5 text-[11px] text-muted-foreground hover:text-foreground"
          >
            {open ? 'Cerrar' : 'Vincular objetivo'}
          </button>
        ) : null}
      </div>

      {metrics.length ? (
        <div className="mt-3 space-y-1.5">
          {metrics.map((metric) => (
            <div key={metric.key} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border/60 px-3 py-2 text-[11px]">
              <div className="min-w-0">
                <p className="truncate font-medium text-foreground">
                  {metric.name} · {metric.lastValue ?? '—'} {metric.unit}
                </p>
                <p className="text-[10px] text-muted-foreground">
                  {metric.objectiveTitle ?? 'Objetivo'} · {metric.lastComputedAt ? formatDate(metric.lastComputedAt) : 'sin medición'}
                </p>
              </div>
              {canWrite ? (
              <button
                type="button"
                onClick={() => void measure(metric)}
                disabled={busy === `measure:${metric.key}`}
                className="rounded-full border border-mint-line px-2.5 py-1 text-[10px] text-mint-text hover:bg-mint-soft disabled:opacity-50"
              >
                {busy === `measure:${metric.key}` ? 'Midiendo…' : 'Medir ahora'}
              </button>
              ) : null}
            </div>
          ))}
        </div>
      ) : (
        <p className="mt-2 text-[11px] text-muted-foreground">Sin métricas vinculadas a esta colección.</p>
      )}

      {open ? (
        <div className="mt-3 grid gap-2 rounded-lg border border-border/60 p-3 sm:grid-cols-2">
          <div className="sm:col-span-2">
            <FieldLabel>Objetivo</FieldLabel>
            <select value={objectiveId} onChange={(event) => setObjectiveId(event.target.value)} className={inputClass}>
              <option value="">—</option>
              {availableObjectives.map((objective) => (
                <option key={objective.objectiveId} value={objective.objectiveId}>
                  {objective.title} · {objective.current ?? 0}/{objective.target} {objective.unit} · {objective.sessionName}
                </option>
              ))}
            </select>
            {!availableObjectives.length ? (
              <p className="mt-1 text-[10px] text-step-text">
                No hay objetivos sin métrica. Crea uno en Office → Tasks y vuelve aquí.
              </p>
            ) : null}
          </div>
          <div>
            <FieldLabel>Operación</FieldLabel>
            <select
              value={op}
              onChange={(event) => setOp(event.target.value as typeof op)}
              className={inputClass}
            >
              <option value="count">count</option>
              <option value="sum">sum</option>
              <option value="avg">avg</option>
              <option value="min">min</option>
              <option value="max">max</option>
            </select>
          </div>
          {op !== 'count' ? (
            <div>
              <FieldLabel>Campo numérico</FieldLabel>
              <select value={fieldKey} onChange={(event) => setFieldKey(event.target.value)} className={inputClass}>
                <option value="">—</option>
                {numericFields.map((field) => (
                  <option key={field.key} value={field.key}>
                    {field.label}
                  </option>
                ))}
              </select>
            </div>
          ) : null}
          <div>
            <FieldLabel hint="(opcional)">Filtro</FieldLabel>
            <select value={filterField} onChange={(event) => setFilterField(event.target.value)} className={inputClass}>
              <option value="">Sin filtro</option>
              {filterFields.map((field) => (
                <option key={field.key} value={field.key}>
                  {field.label}
                </option>
              ))}
            </select>
          </div>
          <div>
            <FieldLabel hint="(opcional)">Valor del filtro</FieldLabel>
            {(() => {
              const field = filterFields.find((entry) => entry.key === filterField);
              if (field?.type === 'select') {
                return (
                  <select value={filterValue} onChange={(event) => setFilterValue(event.target.value)} className={inputClass}>
                    <option value="">—</option>
                    {field.options?.map((option) => (
                      <option key={option.key} value={option.key}>
                        {option.label}
                      </option>
                    ))}
                  </select>
                );
              }
              return (
                <input value={filterValue} onChange={(event) => setFilterValue(event.target.value)} className={inputClass} placeholder="valor exacto" />
              );
            })()}
          </div>
          <div className="sm:col-span-2 flex justify-end">
            <button
              type="button"
              onClick={() => void create()}
              disabled={busy === 'create' || !selectedObjective}
              className="rounded-full border border-brand/40 bg-brand/10 px-3 py-1.5 text-[11px] text-brand hover:bg-brand/15 disabled:opacity-50"
            >
              {busy === 'create' ? 'Calculando…' : 'Vincular y medir'}
            </button>
          </div>
        </div>
      ) : null}
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Create collection                                                   */
/* ------------------------------------------------------------------ */

type DraftField = {
  key: string;
  label: string;
  type: DataFieldType;
  required: boolean;
  indexed: boolean;
  optionsText: string;
};

const emptyField = (): DraftField => ({ key: '', label: '', type: 'text', required: false, indexed: false, optionsText: '' });

function CreateCollectionModal({
  onClose,
  onSeed,
  onCreated,
  onError,
}: {
  onClose: () => void;
  onSeed: (bundle: 'crm' | 'waitlist') => Promise<void>;
  onCreated: (key: string) => Promise<void>;
  onError: (message: string | null) => void;
}) {
  const [tab, setTab] = useState<'templates' | 'custom'>('templates');
  const [name, setName] = useState('');
  const [key, setKey] = useState('');
  const [description, setDescription] = useState('');
  const [retentionDays, setRetentionDays] = useState('');
  const [agentAccess, setAgentAccess] = useState<'read' | 'read_write'>('read');
  const [fields, setFields] = useState<DraftField[]>([{ ...emptyField(), key: 'name', label: 'Nombre', required: true, indexed: true }]);
  const [dedupField, setDedupField] = useState('');
  const [dedupMode, setDedupMode] = useState<'block' | 'warn' | 'merge'>('block');
  const [busy, setBusy] = useState(false);

  const updateField = (index: number, patch: Partial<DraftField>) => {
    setFields((current) => current.map((field, position) => (position === index ? { ...field, ...patch } : field)));
  };

  const submit = async () => {
    setBusy(true);
    onError(null);
    try {
      const normalizedFields = fields
        .filter((field) => field.key.trim() && field.label.trim())
        .map((field) => {
          const options = field.optionsText
            .split(',')
            .map((entry) => entry.trim())
            .filter(Boolean)
            .map((entry) => ({ key: slugifyDataKey(entry), label: entry }));
          if ((field.type === 'select' || field.type === 'multiselect') && !options.length) {
            throw new Error(`El campo "${field.label}" necesita opciones separadas por comas.`);
          }
          return {
            key: field.key.trim(),
            label: field.label.trim(),
            type: field.type,
            required: field.required,
            indexed: field.indexed,
            ...(options.length ? { options } : {}),
          };
        });
      if (!normalizedFields.length) throw new Error('Añade al menos un campo válido.');
      const dedup = dedupField
        ? { fields: [dedupField], mode: dedupMode }
        : undefined;
      const created = await api<{ collection: { key: string } }>('/api/data/collections', {
        method: 'POST',
        body: JSON.stringify({
          action: 'create',
          key: key || slugifyDataKey(name),
          name,
          ...(description.trim() ? { description: description.trim() } : {}),
          fields: normalizedFields,
          ...(dedup ? { dedup } : {}),
          ...(retentionDays ? { retentionDays: Number(retentionDays) } : {}),
          agentAccess,
        }),
      });
      await onCreated(created.collection.key);
    } catch (err) {
      onError(err instanceof Error ? err.message : 'No se pudo crear la colección.');
    } finally {
      setBusy(false);
    }
  };

  const indexedCount = fields.filter((field) => field.indexed).length;

  return (
    <Modal
      title="Nueva colección"
      subtitle="Las plantillas crean colecciones con relaciones. La colección propia admite campos escalares; para relaciones usa el CRM."
      onClose={onClose}
      wide
    >
      <div className="mb-4 flex gap-2">
        <button
          type="button"
          onClick={() => setTab('templates')}
          className={cn('rounded-full px-3 py-1.5 text-xs', tab === 'templates' ? 'bg-brand/15 text-brand' : 'border border-border/70 text-muted-foreground')}
        >
          Plantillas
        </button>
        <button
          type="button"
          onClick={() => setTab('custom')}
          className={cn('rounded-full px-3 py-1.5 text-xs', tab === 'custom' ? 'bg-brand/15 text-brand' : 'border border-border/70 text-muted-foreground')}
        >
          Colección propia
        </button>
      </div>

      {tab === 'templates' ? (
        <div className="grid gap-3 sm:grid-cols-2">
          <button
            type="button"
            onClick={() => void onSeed('crm')}
            className="rounded-xl border border-brand/40 bg-brand/10 px-4 py-4 text-left text-xs text-brand hover:bg-brand/15"
          >
            <p className="font-semibold">CRM</p>
            <p className="mt-1 text-[11px] text-brand/80">companies, contacts, deals, interactions · relaciones y dedup por email/dominio</p>
          </button>
          <button
            type="button"
            onClick={() => void onSeed('waitlist')}
            className="rounded-xl border border-mint-line bg-mint-soft px-4 py-4 text-left text-xs text-mint-text hover:brightness-110"
          >
            <p className="font-semibold">Waitlist</p>
            <p className="mt-1 text-[11px] text-mint-text/80">email único, estado y consentimiento</p>
          </button>
          <div className="sm:col-span-2 rounded-lg border border-border/60 px-3 py-2 text-[10px] text-muted-foreground">
            Se crean solo las colecciones que falten; no se duplican.
          </div>
        </div>
      ) : (
        <div className="space-y-3">
          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <FieldLabel>Nombre</FieldLabel>
              <input
                value={name}
                onChange={(event) => {
                  setName(event.target.value);
                  if (!key) setKey(slugifyDataKey(event.target.value));
                }}
                className={inputClass}
                placeholder="Proveedores"
              />
            </div>
            <div>
              <FieldLabel>Key</FieldLabel>
              <input value={key} onChange={(event) => setKey(slugifyDataKey(event.target.value))} className={inputClass} placeholder="suppliers" />
            </div>
            <div className="sm:col-span-2">
              <FieldLabel>Descripción</FieldLabel>
              <input value={description} onChange={(event) => setDescription(event.target.value)} className={inputClass} placeholder="Para qué sirve" />
            </div>
            <div>
              <FieldLabel hint="(opcional)">Retención (días)</FieldLabel>
              <input
                type="number"
                min={1}
                max={3650}
                value={retentionDays}
                onChange={(event) => setRetentionDays(event.target.value)}
                className={inputClass}
                placeholder="365"
              />
            </div>
            <div>
              <FieldLabel>Acceso de agentes</FieldLabel>
              <select value={agentAccess} onChange={(event) => setAgentAccess(event.target.value as 'read' | 'read_write')} className={inputClass}>
                <option value="read">Lectura</option>
                <option value="read_write">Lectura y escritura</option>
              </select>
            </div>
          </div>

          <div className="rounded-lg border border-border/60 p-2">
            <div className="flex items-center justify-between px-1 py-1">
              <p className="text-[11px] font-medium text-foreground">Campos</p>
              <span className={cn('text-[10px]', indexedCount > 8 ? 'text-danger' : 'text-muted-foreground')}>{indexedCount}/8 indexados</span>
            </div>
            <div className="space-y-2">
              {fields.map((field, index) => (
                <div key={`${index}-${field.key}`} className="grid gap-1.5 rounded-md border border-border/50 p-2 sm:grid-cols-12">
                  <input
                    value={field.key}
                    onChange={(event) => updateField(index, { key: slugifyDataKey(event.target.value) })}
                    placeholder="key"
                    className={cn(inputClass, 'sm:col-span-2')}
                  />
                  <input
                    value={field.label}
                    onChange={(event) => updateField(index, { label: event.target.value })}
                    placeholder="Etiqueta"
                    className={cn(inputClass, 'sm:col-span-3')}
                  />
                  <select
                    value={field.type}
                    onChange={(event) => updateField(index, { type: event.target.value as DataFieldType })}
                    className={cn(inputClass, 'sm:col-span-2')}
                  >
                    {CUSTOM_TYPES.map((type) => (
                      <option key={type} value={type}>
                        {FIELD_TYPE_LABELS[type]}
                      </option>
                    ))}
                  </select>
                  <input
                    value={field.optionsText}
                    onChange={(event) => updateField(index, { optionsText: event.target.value })}
                    placeholder={field.type === 'select' || field.type === 'multiselect' ? 'opciones: a, b, c' : '—'}
                    disabled={field.type !== 'select' && field.type !== 'multiselect'}
                    className={cn(inputClass, 'sm:col-span-3 disabled:opacity-40')}
                  />
                  <label className="flex items-center gap-1 text-[10px] text-muted-foreground">
                    <input type="checkbox" checked={field.required} onChange={(event) => updateField(index, { required: event.target.checked })} />
                    req.
                  </label>
                  <div className="flex items-center justify-between gap-1">
                    <label className="flex items-center gap-1 text-[10px] text-muted-foreground">
                      <input type="checkbox" checked={field.indexed} onChange={(event) => updateField(index, { indexed: event.target.checked })} />
                      idx.
                    </label>
                    <button
                      type="button"
                      onClick={() => setFields((current) => current.filter((_, position) => position !== index))}
                      className="text-muted-foreground hover:text-danger"
                      aria-label="Quitar campo"
                    >
                      <X size={13} />
                    </button>
                  </div>
                </div>
              ))}
            </div>
            <button
              type="button"
              onClick={() => setFields((current) => [...current, emptyField()])}
              className="mt-2 inline-flex items-center gap-1 rounded-full border border-border/70 px-2.5 py-1 text-[10px] text-muted-foreground hover:text-foreground"
            >
              <Plus size={11} /> Añadir campo
            </button>
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <FieldLabel hint="(opcional)">Campo de dedup</FieldLabel>
              <select value={dedupField} onChange={(event) => setDedupField(event.target.value)} className={inputClass}>
                <option value="">Sin dedup</option>
                {fields
                  .filter((field) => field.key && ['text', 'email', 'phone', 'url', 'select'].includes(field.type))
                  .map((field) => (
                    <option key={field.key} value={field.key}>
                      {field.label || field.key}
                    </option>
                  ))}
              </select>
            </div>
            <div>
              <FieldLabel>Modo de dedup</FieldLabel>
              <select value={dedupMode} onChange={(event) => setDedupMode(event.target.value as typeof dedupMode)} className={inputClass} disabled={!dedupField}>
                <option value="block">Bloquear duplicado</option>
                <option value="warn">Avisar y crear</option>
                <option value="merge">Fusionar campos vacíos</option>
              </select>
            </div>
          </div>

          <div className="flex items-center justify-between gap-2">
            <p className="text-[10px] text-muted-foreground">
              No se admiten datos sensibles (salud, financieros, credenciales) en esta versión.
            </p>
            <button
              type="button"
              onClick={() => void submit()}
              disabled={busy || !name.trim() || !fields.some((field) => field.key && field.label)}
              className="rounded-full border border-brand/40 bg-brand/10 px-3 py-1.5 text-xs text-brand hover:bg-brand/15 disabled:opacity-50"
            >
              {busy ? 'Creando…' : 'Crear colección'}
            </button>
          </div>
        </div>
      )}
    </Modal>
  );
}
