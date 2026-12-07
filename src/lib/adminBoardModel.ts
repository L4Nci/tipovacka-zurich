export const BOARD_STATUSES = ['idea', 'parked', 'waiting', 'next', 'doing', 'done'] as const;
export type BoardStatus = typeof BOARD_STATUSES[number];

export const BOARD_LABELS: Record<BoardStatus, string> = {
  idea: 'Nápady',
  parked: 'Odloženo',
  waiting: 'Čeká na něco',
  next: 'Na řadě',
  doing: 'Řeším',
  done: 'Hotovo'
};

export type BoardTask = {
  id: string;
  title: string;
  description: string;
  status: BoardStatus;
  area: string;
  waiting_on: string;
  priority: 1 | 2 | 3;
  created_by: 'owner' | 'claude';
  created_at: string;
  updated_at: string;
  done_at: string | null;
};

export type BoardComment = {
  id: string;
  task_id: string;
  author: 'owner' | 'claude';
  body: string;
  created_at: string;
};

/** Next/previous lane for the arrow buttons; null at the ends. */
export const neighbourStatus = (status: BoardStatus, direction: -1 | 1): BoardStatus | null =>
  BOARD_STATUSES[BOARD_STATUSES.indexOf(status) + direction] ?? null;

/** Lane order: priority first, then most recently touched. */
export const sortLane = (tasks: BoardTask[]) =>
  [...tasks].sort((a, b) => a.priority - b.priority || b.updated_at.localeCompare(a.updated_at));

export const groupByStatus = (tasks: BoardTask[]) =>
  Object.fromEntries(BOARD_STATUSES.map(status => [status, sortLane(tasks.filter(task => task.status === status))])) as
    Record<BoardStatus, BoardTask[]>;

