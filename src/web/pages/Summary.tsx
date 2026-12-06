import { useEffect, useState } from 'react';
import type { OccurrenceDto, Page } from '../../shared/schemas';
import { api } from '../lib/api';
import { formatDate, formatPercent } from '../lib/format';
import { usePlan } from '../lib/plan-context';
import { MetricCard } from '../components/MetricCard';

type Rate = { numerator: number; denominator: number; value: number | null };

/** Indicateur en verre sur le bandeau violet : valeur, fraction et jauge. */
function RateCard({ label, rate }: { label: string; rate: Rate }) {
  const percent = rate.value === null ? 0 : Math.round(rate.value * 1000) / 10;
  return (
    <div className="glass-dark rounded-lg p-4">
      <p className="text-sm text-white/85">{label}</p>
      <p className="mt-1 text-3xl font-light tabular-nums">
        {formatPercent(rate.value)}
        <span className="ml-2 text-base text-white/80">
          ({rate.numerator}/{rate.denominator})
        </span>
      </p>
      <div className="mt-3 h-1.5 overflow-hidden rounded-full bg-white/20" aria-hidden="true">
        <div
          className="h-full rounded-full bg-[var(--color-brand-accent)]"
          style={{ width: `${Math.min(100, Math.max(0, percent))}%` }}
        />
      </div>
    </div>
  );
}

type Summary = {
  counts: {
    total: number;
    open: number;
    fait_true: number;
    fait_false: number;
    conforme: number;
    partiellement_conforme: number;
    non_conforme: number;
    non_applicable: number;
  };
  realization_rate: { numerator: number; denominator: number; value: number | null };
  conformity_rate: { numerator: number; denominator: number; value: number | null };
  automation_rate: { numerator: number; denominator: number; value: number | null };
  by_referentiel: { referentiel: string; counts: { total: number } }[];
};

export function Summary() {
  const { plan, labelOf } = usePlan();
  const [summary, setSummary] = useState<Summary | null>(null);
  const [next, setNext] = useState<OccurrenceDto[]>([]);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!plan) return;
    let active = true;
    Promise.all([
      api.get<Summary>(`/api/v1/plans/${plan.id}/summary`),
      api.get<Page<OccurrenceDto>>(`/api/v1/plans/${plan.id}/occurrences`, {
        state: 'open',
        page_size: 5,
      }),
    ])
      .then(([summaryData, occurrences]) => {
        if (!active) return;
        setSummary(summaryData);
        setNext(occurrences.items);
      })
      .catch((cause: unknown) => active && setError(String(cause)));
    return () => {
      active = false;
    };
  }, [plan]);

  if (!plan) return <p className="text-[var(--color-text-secondary)]">Aucun plan disponible.</p>;
  if (error)
    return (
      <p className="text-sm text-red-700" role="alert">
        {error}
      </p>
    );
  if (!summary) return <p className="text-[var(--color-text-secondary)]">Chargement…</p>;

  return (
    <section className="space-y-6">
      <div className="hero-band overflow-hidden rounded-xl p-6 shadow-[0_32px_80px_-48px_rgba(54,0,88,0.8)] md:p-8">
        <p className="text-sm text-white/80">Plan {plan.year}</p>
        <h1 className="mt-1 text-4xl font-light tracking-[-0.04em]">Synthèse — {plan.name}</h1>
        <div className="mt-6 grid grid-cols-1 gap-4 md:grid-cols-3">
          <RateCard label="Taux de réalisation" rate={summary.realization_rate} />
          <RateCard label="Taux de conformité" rate={summary.conformity_rate} />
          <RateCard label="Automatisation (contrôles actifs)" rate={summary.automation_rate} />
        </div>
      </div>

      <div className="grid grid-cols-2 gap-4 md:grid-cols-4">
        <MetricCard label="Total" value={String(summary.counts.total)} />
        <MetricCard label="À renseigner" value={String(summary.counts.open)} />
        <MetricCard label="Réalisés" value={String(summary.counts.fait_true)} />
        <MetricCard label="Non réalisés" value={String(summary.counts.fait_false)} />
      </div>

      <div className="panel">
        <h2 className="border-b border-[var(--color-border-brand)] px-4 py-3 text-sm font-medium">
          Prochaines occurrences
        </h2>
        <table className="w-full text-sm">
          <thead className="text-left text-xs text-[var(--color-text-secondary)]">
            <tr>
              <th className="px-4 py-2">Date</th>
              <th className="px-4 py-2">Code</th>
              <th className="px-4 py-2">Référentiel</th>
            </tr>
          </thead>
          <tbody>
            {next.length === 0 ? (
              <tr>
                <td className="px-4 py-3 text-[var(--color-text-secondary)]" colSpan={3}>
                  Aucune occurrence à venir.
                </td>
              </tr>
            ) : (
              next.map((occurrence) => (
                <tr key={occurrence.id} className="border-t border-[var(--color-border-brand)]">
                  <td className="px-4 py-2 tabular-nums">
                    {formatDate(occurrence.occurrence_date)}
                  </td>
                  <td className="px-4 py-2 font-medium">{occurrence.control.code}</td>
                  <td className="px-4 py-2">
                    {occurrence.control.referentials.map(labelOf).join(' + ')}
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
    </section>
  );
}
