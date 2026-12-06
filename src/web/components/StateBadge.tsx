import {
  CircleCheck,
  CircleDashed,
  CircleMinus,
  CircleX,
  History,
  type LucideIcon,
  TriangleAlert,
} from 'lucide-react';
import type { OccurrenceDto } from '../../shared/schemas';
import { CONFORMITE_LABELS } from '../lib/format';

type Tone = { icon: LucideIcon; className: string };

// La couleur ne porte jamais seule l'information : chaque état a son icône et son libellé.
const TONES = {
  superseded: { icon: History, className: 'bg-slate-100 text-slate-700 ring-slate-300' },
  open: {
    icon: CircleDashed,
    className: 'bg-white text-[var(--color-text-secondary)] ring-[var(--color-border-brand)]',
  },
  filled: { icon: CircleCheck, className: 'bg-slate-100 text-slate-700 ring-slate-300' },
  not_done: { icon: CircleX, className: 'bg-amber-50 text-amber-900 ring-amber-300' },
  conforme: { icon: CircleCheck, className: 'bg-emerald-50 text-emerald-800 ring-emerald-300' },
  partiellement_conforme: {
    icon: TriangleAlert,
    className: 'bg-amber-50 text-amber-900 ring-amber-300',
  },
  non_conforme: { icon: CircleX, className: 'bg-red-50 text-red-800 ring-red-300' },
  non_applicable: { icon: CircleMinus, className: 'bg-slate-100 text-slate-700 ring-slate-300' },
} satisfies Record<string, Tone>;

const CONFORMITE_TONES: Partial<Record<string, Tone>> = TONES;

function Badge({ tone, label }: { tone: Tone; label: string }) {
  const Icon = tone.icon;
  return (
    <span
      className={`inline-flex items-center gap-1 whitespace-nowrap rounded-full px-2 py-0.5 text-xs ring-1 ring-inset ${tone.className}`}
    >
      <Icon aria-hidden="true" className="size-3.5 shrink-0" />
      {label}
    </span>
  );
}

export function StateBadge({ occurrence }: { occurrence: OccurrenceDto }) {
  if (occurrence.state === 'superseded')
    return <Badge tone={TONES.superseded} label="Supplantée" />;
  if (occurrence.state === 'open') return <Badge tone={TONES.open} label="À renseigner" />;
  const realization = occurrence.realization;
  if (!realization) return <Badge tone={TONES.filled} label="Renseigné" />;
  if (!realization.fait) return <Badge tone={TONES.not_done} label="Non réalisé" />;
  return (
    <Badge
      tone={CONFORMITE_TONES[realization.conformite] ?? TONES.filled}
      label={CONFORMITE_LABELS[realization.conformite] ?? realization.conformite}
    />
  );
}
