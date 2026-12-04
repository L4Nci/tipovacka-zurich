import { Calendar, CheckCircle2, ShieldCheck, Trophy } from 'lucide-react';

const icons = { matches: Calendar, results: CheckCircle2, leaderboard: Trophy, winner: Trophy, admin: ShieldCheck };
export type CompetitionTab = keyof typeof icons;

export function CompetitionBottomNav<T extends CompetitionTab>({ items, active, onSelect }: {
  items: { id: T; label: string }[];
  active: string;
  onSelect: (tab: T) => void;
}) {
  return <nav className="fixed bottom-0 left-0 right-0 z-50 mx-auto flex max-w-lg items-center justify-around border-t border-slate-200 bg-white">
    {items.map(({ id, label }) => {
      const Icon = icons[id];
      return <button key={id} type="button" aria-current={active === id ? 'page' : undefined} onClick={() => onSelect(id)}
        className={`flex min-h-11 min-w-0 flex-1 flex-col items-center justify-center gap-1 border-t-2 px-1 py-2 transition-colors motion-reduce:transition-none ${active === id ? 'border-fan-coral text-fan-ink' : 'border-transparent text-slate-600'}`}>
        <Icon aria-hidden="true" className="h-6 w-6 shrink-0" />
        <span className="max-w-full break-words text-center text-[10px] font-bold uppercase">{label}</span>
      </button>;
    })}
  </nav>;
}
