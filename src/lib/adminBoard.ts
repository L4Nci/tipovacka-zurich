import { supabase } from './supabase.ts';
import type { BoardComment, BoardStatus, BoardTask } from './adminBoardModel.ts';
export * from './adminBoardModel.ts';

export const fetchBoard = async () => {
  const [tasks, comments] = await Promise.all([
    supabase.from('admin_tasks').select('*').order('updated_at', { ascending: false }),
    supabase.from('admin_task_comments').select('*').order('created_at', { ascending: true })
  ]);
  if (tasks.error) throw tasks.error;
  if (comments.error) throw comments.error;
  return { tasks: (tasks.data || []) as BoardTask[], comments: (comments.data || []) as BoardComment[] };
};

export const createBoardTask = async (title: string, status: BoardStatus = 'idea') => {
  const { error } = await supabase.from('admin_tasks').insert({ title: title.trim(), status, created_by: 'owner' });
  if (error) throw error;
};

export const updateBoardTask = async (id: string, patch: Partial<Pick<BoardTask,
  'title' | 'description' | 'status' | 'area' | 'waiting_on' | 'priority'>>) => {
  const { error } = await supabase.from('admin_tasks').update(patch).eq('id', id);
  if (error) throw error;
};

export const deleteBoardTask = async (id: string) => {
  const { error } = await supabase.from('admin_tasks').delete().eq('id', id);
  if (error) throw error;
};

export const addBoardComment = async (taskId: string, body: string) => {
  const { error } = await supabase.from('admin_task_comments')
    .insert({ task_id: taskId, body: body.trim(), author: 'owner' });
  if (error) throw error;
};
