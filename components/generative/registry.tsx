import type { GenUiBlock } from '@/src/modules/generativeUi/schema';
import { ApprovalCard } from './approval';
import { Chart } from './chart';
import { DataTable } from './data-table';
import { InfoCard } from './info-card';
import { MetricGrid } from './metric-grid';
import { Steps } from './steps';
import { TeamPicker } from './team-picker';

/**
 * Catálogo cerrado de componentes. El modelo solo puede elegir uno de estos
 * `type`; cualquier otra cosa la rechaza Zod antes de llegar aquí.
 */
export function BlockView({ block }: { block: GenUiBlock }) {
  switch (block.type) {
    case 'info_card':
      return <InfoCard block={block} />;
    case 'metric_grid':
      return <MetricGrid block={block} />;
    case 'table':
      return <DataTable block={block} />;
    case 'chart':
      return <Chart block={block} />;
    case 'steps':
      return <Steps block={block} />;
    case 'team_picker':
      return <TeamPicker block={block} />;
    case 'approval':
      return <ApprovalCard block={block} />;
    default:
      return null;
  }
}
