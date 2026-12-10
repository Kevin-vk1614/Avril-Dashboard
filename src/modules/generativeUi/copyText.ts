/**
 * C4 — texto plano de una tarjeta generativa para el botón Copiar.
 *
 * Incluye solo lo visible y útil (títulos, campos, filas, pasos), nunca
 * proposalId, expiresAt, metadatos internos ni acciones ejecutables. El
 * documento llega ya validado por el servidor/cliente.
 */
import type { GenUiBlock, GenUiDocument } from './schema.ts';

function line(...parts: Array<string | null | undefined>): string {
  return parts.filter((part): part is string => Boolean(part && part.trim())).join(' · ');
}

function blockText(block: GenUiBlock): string {
  const props = block.props as any;
  switch (block.type) {
    case 'info_card': {
      const fields = (Array.isArray(props.fields) ? props.fields : []).map((field: any) =>
        line(field.label, field.value, field.status ? `(${field.status})` : null)
      );
      return [props.title, props.subtitle, ...fields, props.footer].filter(Boolean).join('\n');
    }
    case 'metric_grid': {
      const items = (Array.isArray(props.items) ? props.items : []).map((item: any) =>
        line(item.label, String(item.value), item.unit, item.delta, item.hint)
      );
      return [props.title, ...items].filter(Boolean).join('\n');
    }
    case 'table': {
      const columns = Array.isArray(props.columns) ? props.columns : [];
      const header = columns.map((column: any) => column.label ?? column.key).join(' | ');
      const rows = (Array.isArray(props.rows) ? props.rows : []).map((row: any) =>
        columns.map((column: any) => String(row?.[column.key] ?? '')).join(' | ')
      );
      return [props.title, header, ...rows, props.caption].filter(Boolean).join('\n');
    }
    case 'chart': {
      if (props.kind === 'progress') {
        return line(props.title, props.label, `${props.value}%`);
      }
      const series = (Array.isArray(props.series) ? props.series : []).map((entry: any) =>
        line(entry.label, (entry.values ?? []).join(', '))
      );
      return [props.title, line(props.kind, (props.labels ?? []).join(', ')), ...series]
        .filter(Boolean)
        .join('\n');
    }
    case 'steps': {
      const items = (Array.isArray(props.items) ? props.items : []).map((item: any) =>
        line(item.status ? `[${item.status}]` : null, item.label, item.detail)
      );
      return [props.title, ...items].filter(Boolean).join('\n');
    }
    case 'team_picker': {
      const options = (Array.isArray(props.options) ? props.options : []).map((option: any) =>
        line(option.name, option.reason, option.recommended ? '(recomendado)' : null)
      );
      return [props.title, props.subtitle, ...options].filter(Boolean).join('\n');
    }
    case 'approval': {
      return [props.title, props.summary, props.tool ? `[${props.tool}]` : null]
        .filter(Boolean)
        .join('\n');
    }
    default:
      return '';
  }
}

export function genUiToPlainText(doc: GenUiDocument | null | undefined): string {
  if (!doc || !Array.isArray(doc.blocks) || !doc.blocks.length) return '';
  return doc.blocks.map(blockText).filter(Boolean).join('\n\n');
}
