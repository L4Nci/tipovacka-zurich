import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { ChevronLeft, ChevronRight, KanbanSquare, MessageSquare, Plus, RefreshCcw, Trash2, X } from 'lucide-react';
import {
  BOARD_LABELS, BOARD_STATUSES, addBoardComment, createBoardTask, deleteBoardTask, fetchBoard,
  groupByStatus, neighbourStatus, updateBoardTask,
  type BoardComment, type BoardStatus, type BoardTask
} from '../lib/adminBoard.ts';

const PRIORITY_DOT: Record<number, string> = { 1: 'bg-red-500', 2: 'bg-amber-400', 3: 'bg-slate-300' };
const when = (iso: string) => new Date(iso).toLocaleString('cs-CZ', { day: 'numeric', month: 'numeric', hour: '2-digit', minute: '2-digit' });

/** Interní úkolník pro admina a Claude. Data žijí v admin_tasks (RLS jen pro admina). */
export default function AdminBoard() {
  const [tasks, setTasks] = useState<BoardTask[]>([]);
  const [comments, setComments] = useState<BoardComment[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [openId, setOpenId] = useState<string | null>(null);
  const [newTitle, setNewTitle] = useState('');
  const [commentDraft, setCommentDraft] = useState('');
  const [showDone, setShowDone] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const board = await fetchBoard();
      setTasks(board.tasks);
      setComments(board.comments);
    } catch (reason: any) {
      setError(reason?.message || 'Úkolník se nepodařilo načíst.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { void load(); }, [load]);

  const run = async (action: () => Promise<unknown>) => {
    setError('');
    try { await action(); await load(); } catch (reason: any) { setError(reason?.message || 'Akce se nepodařila.'); }
  };

  const lanes = useMemo(() => groupByStatus(tasks), [tasks]);
  const open = tasks.find(task => task.id === openId) || null;
  const openComments = comments.filter(comment => comment.task_id === openId);
  const commentCount = (id: string) => comments.filter(comment => comment.task_id === id).length;
  const visibleStatuses = BOARD_STATUSES.filter(status => showDone || status !== 'done');

  return (
    <section className="mb-6 rounded-3xl border border-slate-100 bg-white p-5 shadow-sm" aria-label="Úkolník">
      <div className="flex items-center justify-between gap-3">
        <h3 className="flex items-center gap-2 text-xs font-black uppercase tracking-widest text-slate-400">
          <KanbanSquare className="h-4 w-4" /> Úkolník
        </h3>
        <div className="flex items-center gap-2">
          <button type="button" onClick={() => setShowDone(value => !value)}
            className="rounded-xl bg-slate-50 px-3 py-2 text-[10px] font-black uppercase text-slate-500">
            {showDone ? 'Skrýt hotové' : `Hotové (${lanes.done.length})`}
          </button>
          <button type="button" onClick={() => void load()} disabled={loading} aria-label="Obnovit úkolník"
            className="flex h-10 w-10 items-center justify-center rounded-xl bg-slate-50 text-slate-500 disabled:opacity-50">
            <RefreshCcw className={`h-4 w-4 ${loading ? 'animate-spin motion-reduce:animate-none' : ''}`} />
          </button>
        </div>
      </div>

      <form className="mt-4 flex gap-2" onSubmit={event => {
        event.preventDefault();
        if (!newTitle.trim()) return;
        const title = newTitle;
        setNewTitle('');
        void run(() => createBoardTask(title));
      }}>
        <input value={newTitle} onChange={event => setNewTitle(event.target.value)} maxLength={200}
          placeholder="Nový úkol nebo nápad (spadne do Nápadů)"
          className="min-w-0 flex-1 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs font-medium focus:outline-none focus:ring-1 focus:ring-red-600" />
        <button type="submit" aria-label="Přidat úkol" className="flex h-10 w-10 items-center justify-center rounded-xl bg-slate-900 text-white">
          <Plus className="h-4 w-4" />
        </button>
      </form>

      {error && <p role="alert" className="mt-3 rounded-2xl bg-red-50 p-3 text-xs font-semibold text-red-600">{error}</p>}

      <div className="mt-4 lg:flex lg:items-start lg:gap-4">
      <div className="flex min-w-0 flex-1 gap-3 overflow-x-auto pb-2 lg:grid lg:overflow-visible lg:[grid-template-columns:repeat(var(--cols),minmax(0,1fr))]"
        style={{ '--cols': visibleStatuses.length } as React.CSSProperties}>
        {visibleStatuses.map(status => (
          <div key={status} className="w-64 shrink-0 rounded-2xl bg-slate-50 p-2 lg:w-auto">
            <p className="px-1 pb-2 text-[10px] font-black uppercase tracking-widest text-slate-400">
              {BOARD_LABELS[status]} · {lanes[status].length}
            </p>
            <div className="space-y-2">
              {lanes[status].map(task => (
                <div key={task.id} className="rounded-xl border border-slate-100 bg-white p-3 shadow-sm">
                  <button type="button" onClick={() => { setOpenId(task.id); setCommentDraft(''); }} className="block w-full text-left">
                    <span className="flex items-start gap-2">
                      <span className={`mt-1 h-2 w-2 shrink-0 rounded-full ${PRIORITY_DOT[task.priority]}`} aria-label={`Priorita ${task.priority}`} />
                      <span className="text-xs font-bold leading-snug text-slate-900">{task.title}</span>
                    </span>
                    {task.waiting_on && <span className="mt-1 block text-[10px] font-semibold text-amber-600">Čeká: {task.waiting_on}</span>}
                    <span className="mt-1 flex flex-wrap items-center gap-1.5 text-[9px] font-black uppercase text-slate-400">
                      {task.area && <span className="rounded-md bg-slate-100 px-1.5 py-0.5">{task.area}</span>}
                      {task.created_by === 'claude' && <span className="rounded-md bg-red-50 px-1.5 py-0.5 text-red-500">Claude</span>}
                      {commentCount(task.id) > 0 && <span className="flex items-center gap-0.5"><MessageSquare className="h-3 w-3" />{commentCount(task.id)}</span>}
                    </span>
                  </button>
                  <div className="mt-2 flex justify-between">
                    {[-1, 1].map(direction => {
                      const target = neighbourStatus(task.status, direction as -1 | 1);
                      const Icon = direction === -1 ? ChevronLeft : ChevronRight;
                      return (
                        <button key={direction} type="button" disabled={!target}
                          aria-label={target ? `Přesunout do: ${BOARD_LABELS[target]}` : 'Nelze přesunout'}
                          onClick={() => target && void run(() => updateBoardTask(task.id, { status: target }))}
                          className="flex h-8 w-8 items-center justify-center rounded-lg bg-slate-50 text-slate-500 disabled:opacity-20">
                          <Icon className="h-4 w-4" />
                        </button>
                      );
                    })}
                  </div>
                </div>
              ))}
              {lanes[status].length === 0 && <p className="px-1 pb-2 text-[10px] font-semibold text-slate-300">Prázdno</p>}
            </div>
          </div>
        ))}
      </div>

      {open && (
        <div className="mt-4 rounded-2xl border border-slate-200 bg-white p-4 lg:sticky lg:top-24 lg:mt-0 lg:w-96 lg:shrink-0" role="dialog" aria-label="Detail úkolu">
          <div className="flex items-start justify-between gap-3">
            <input key={open.id + 'title'} defaultValue={open.title} maxLength={200}
              onBlur={event => { const value = event.target.value.trim(); if (value && value !== open.title) void run(() => updateBoardTask(open.id, { title: value })); }}
              className="min-w-0 flex-1 rounded-lg border border-transparent px-1 text-sm font-black text-slate-900 hover:border-slate-200 focus:border-slate-300 focus:outline-none" />
            <button type="button" onClick={() => setOpenId(null)} aria-label="Zavřít detail" className="flex h-8 w-8 items-center justify-center rounded-lg bg-slate-50 text-slate-500">
              <X className="h-4 w-4" />
            </button>
          </div>
          <div className="mt-3 grid grid-cols-2 gap-2">
            <label className="text-[10px] font-black uppercase text-slate-400">Stav
              <select value={open.status} onChange={event => void run(() => updateBoardTask(open.id, { status: event.target.value as BoardStatus }))}
                className="mt-1 w-full rounded-lg border border-slate-200 bg-slate-50 px-2 py-2 text-xs font-semibold normal-case text-slate-900">
                {BOARD_STATUSES.map(status => <option key={status} value={status}>{BOARD_LABELS[status]}</option>)}
              </select>
            </label>
            <label className="text-[10px] font-black uppercase text-slate-400">Priorita
              <select value={open.priority} onChange={event => void run(() => updateBoardTask(open.id, { priority: Number(event.target.value) as 1 | 2 | 3 }))}
                className="mt-1 w-full rounded-lg border border-slate-200 bg-slate-50 px-2 py-2 text-xs font-semibold normal-case text-slate-900">
                <option value={1}>1 · vysoká</option><option value={2}>2 · běžná</option><option value={3}>3 · nízká</option>
              </select>
            </label>
            <label className="text-[10px] font-black uppercase text-slate-400">Oblast
              <input key={open.id + 'area'} defaultValue={open.area} maxLength={40}
                onBlur={event => event.target.value !== open.area && void run(() => updateBoardTask(open.id, { area: event.target.value.trim() }))}
                className="mt-1 w-full rounded-lg border border-slate-200 bg-slate-50 px-2 py-2 text-xs font-semibold normal-case text-slate-900" />
            </label>
            <label className="text-[10px] font-black uppercase text-slate-400">Čeká na
              <input key={open.id + 'wait'} defaultValue={open.waiting_on} maxLength={200}
                onBlur={event => event.target.value !== open.waiting_on && void run(() => updateBoardTask(open.id, { waiting_on: event.target.value.trim() }))}
                className="mt-1 w-full rounded-lg border border-slate-200 bg-slate-50 px-2 py-2 text-xs font-semibold normal-case text-slate-900" />
            </label>
          </div>
          <label className="mt-2 block text-[10px] font-black uppercase text-slate-400">Popis
            <textarea key={open.id + 'desc'} defaultValue={open.description} maxLength={4000} rows={3}
              onBlur={event => event.target.value !== open.description && void run(() => updateBoardTask(open.id, { description: event.target.value }))}
              className="mt-1 w-full resize-y rounded-lg border border-slate-200 bg-slate-50 px-2 py-2 text-xs font-medium normal-case text-slate-900" />
          </label>

          <p className="mt-3 text-[10px] font-black uppercase text-slate-400">Komentáře</p>
          <ul className="mt-1 space-y-2">
            {openComments.map(comment => (
              <li key={comment.id} className={`rounded-xl p-2 text-xs ${comment.author === 'claude' ? 'bg-red-50' : 'bg-slate-50'}`}>
                <span className="block text-[9px] font-black uppercase text-slate-400">{comment.author === 'claude' ? 'Claude' : 'Ty'} · {when(comment.created_at)}</span>
                <span className="whitespace-pre-wrap font-medium text-slate-800">{comment.body}</span>
              </li>
            ))}
            {openComments.length === 0 && <li className="text-[10px] font-semibold text-slate-300">Zatím bez komentářů</li>}
          </ul>
          <form className="mt-2 flex gap-2" onSubmit={event => {
            event.preventDefault();
            if (!commentDraft.trim()) return;
            const body = commentDraft;
            setCommentDraft('');
            void run(() => addBoardComment(open.id, body));
          }}>
            <input value={commentDraft} onChange={event => setCommentDraft(event.target.value)} maxLength={4000} placeholder="Napsat komentář"
              className="min-w-0 flex-1 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs font-medium focus:outline-none focus:ring-1 focus:ring-red-600" />
            <button type="submit" className="rounded-xl bg-slate-900 px-3 text-[10px] font-black uppercase text-white">Poslat</button>
          </form>
          <button type="button" onClick={() => { if (window.confirm('Smazat úkol včetně komentářů? Nelze vrátit.')) { const id = open.id; setOpenId(null); void run(() => deleteBoardTask(id)); } }}
            className="mt-3 flex items-center gap-1 text-[10px] font-black uppercase text-slate-400 hover:text-red-600">
            <Trash2 className="h-3 w-3" /> Smazat úkol
          </button>
        </div>
      )}
      </div>
    </section>
  );
}
