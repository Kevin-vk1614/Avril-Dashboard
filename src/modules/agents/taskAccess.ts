import type { BoardTask } from '../../lib/tasksServer';

type TaskOwner = Pick<BoardTask, 'assigneeKind' | 'assigneeAgentKey' | 'assigneeAddress' | 'createdBy'>;

export function isUnassignedTask(task: TaskOwner): boolean {
  return !task.assigneeKind && !task.assigneeAgentKey && !task.assigneeAddress;
}

/** A specialist owns assigned work and unassigned work it created, not other agents' tasks. */
export function canEditSpecialistTask(task: TaskOwner, agentKey: string): boolean {
  return (task.assigneeKind === 'agent' && task.assigneeAgentKey === agentKey)
    || (isUnassignedTask(task) && task.createdBy === `agent:${agentKey}`);
}
