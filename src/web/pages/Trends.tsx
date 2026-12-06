import { useEffect, useState } from 'react';
import { Button } from '@/components/ui/button';
import { api } from '../lib/api';

type Rate = { numerator: number; denominator: number; value: number | null };

type TrendSummary = {
  counts: { total: number; fait_true: number; conforme: number };
  realization_rate: Rate;
  conformity_rate: Rate;
};

type TrendPoint = {
  plan_id: string;
  year: number;
  name: string;
  summary: TrendSummary;
};

export function Trends() {
  const [rows, setRows] = useState<TrendPoint[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [referentiel, setReferentiel] = useState('');
  const [state, setState] = useState('');

  useEffect(() => {
    let active = true;
    api
      .get<TrendPoint[]>('/api/v1/trends', {
        referentiel: referentiel || undefined,
        state: state || undefined,
      })
      .then((data) => active && setRows(data))
      .catch((cause: unknown) => active && setError(String(cause)));
    return () => {
      active = false;
    };
  }, [referentiel, state]);

  const exportCsv = () => {
    const header = [
      'Annee',
      'Plan',
      'Occurrences',
      'Renseignees',
      'Conformes',
      'Realisation',
      'Conformite',
    ];
    const lines = rows.map((row) => [
      row.year,
      `"${row.name.replace(/"/g, '""')}"`,
      row.summary.counts.total,
      row.summary.counts.fait_true,
      row.summary.counts.conforme,
      row.summary.realization_rate.value ?? '',
      row.summary.conformity_rate.value ?? '',
    ]);
    const csv = [header.join(';'), ...lines.map((line) => line.join(';'))].join('\r\n');
    const blob = new Blob([`\uFEFF${csv}`], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = 'tendances.csv';
    link.click();
    URL.revokeObjectURL(url);
  };

  return (
    <section className="space-y-5">
      <div className="flex flex-wrap items-center gap-3">
        <h1 className="min-w-0 text-3xl font-semibold tracking-[-0.05em] sm:text-5xl">
          Tendances multi-années
        </h1>
        <Button variant="outline" onClick={exportCsv}>
          Export CSV
        </Button>
      </div>

      <div className="flex flex-wrap items-end gap-3">
        <div>
          <label htmlFor="trend-referentiel" className="text-xs text-[var(--color-text-secondary)]">
            Référentiel
          </label>
          <select
            id="trend-referentiel"
            className="rounded-md border border-[var(--color-border-brand)] bg-white px-2 py-2 text-sm"
            value={referentiel}
            onChange={(event) => setReferentiel(event.target.value)}
          >
            <option value="">Tous</option>
            <option value="iso_27001">ISO 27001</option>
            <option value="isae_3402_t2">ISAE 3402 Type 2</option>
          </select>
        </div>
        <div>
          <label htmlFor="trend-state" className="text-xs text-[var(--color-text-secondary)]">
            État
          </label>
          <select
            id="trend-state"
            className="rounded-md border border-[var(--color-border-brand)] bg-white px-2 py-2 text-sm"
            value={state}
            onChange={(event) => setState(event.target.value)}
          >
            <option value="">Courantes</option>
            <option value="open">À renseigner</option>
            <option value="completed">Renseignées</option>
          </select>
        </div>
      </div>

      {error ? (
        <p className="text-sm text-red-700" role="alert">
          {error}
        </p>
      ) : null}

      <TrendChart rows={rows} />

      <div className="overflow-x-auto panel">
        <table className="w-full text-sm">
          <thead className="text-left text-xs text-[var(--color-text-secondary)]">
            <tr>
              <th className="px-3 py-2">Année</th>
              <th className="px-3 py-2">Plan</th>
              <th className="px-3 py-2">Occurrences</th>
              <th className="px-3 py-2">Renseignées</th>
              <th className="px-3 py-2">Conformes</th>
              <th className="px-3 py-2">Réalisation</th>
              <th className="px-3 py-2">Conformité</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.plan_id} className="border-t border-[var(--color-border-brand)]">
                <td className="px-3 py-2 tabular-nums">{row.year}</td>
                <td className="px-3 py-2">{row.name}</td>
                <td className="px-3 py-2 tabular-nums">{row.summary.counts.total}</td>
                <td className="px-3 py-2 tabular-nums">{row.summary.counts.fait_true}</td>
                <td className="px-3 py-2 tabular-nums">{row.summary.counts.conforme}</td>
                <td className="px-3 py-2 tabular-nums">
                  {row.summary.realization_rate.value === null
                    ? '—'
                    : `${Math.round(row.summary.realization_rate.value * 100)} %`}
                </td>
                <td className="px-3 py-2 tabular-nums">
                  {row.summary.conformity_rate.value === null
                    ? '—'
                    : `${Math.round(row.summary.conformity_rate.value * 100)} %`}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

// Two series on one 0–100 % axis (both are rates). Colours validated for
// colour-vision deficiency against the white panel; identity also carried by
// the legend and the labels, never by colour alone.
const SERIES = [
  { key: 'realization_rate', label: 'Réalisation', color: '#5b34e0' },
  { key: 'conformity_rate', label: 'Conformité', color: '#0a8f5a' },
] as const;

const PLOT_HEIGHT = 200;
const TICKS = [0, 25, 50, 75, 100];

function percent(value: number | null): string {
  return value === null ? '—' : `${Math.round(value * 100)} %`;
}

function TrendChart({ rows }: { rows: TrendPoint[] }) {
  const [active, setActive] = useState<string | null>(null);
  const ordered = [...rows].sort((left, right) => left.year - right.year);
  const last = ordered.at(-1)?.plan_id;
  const description = ordered
    .map(
      (row) =>
        `${row.year} : réalisation ${percent(row.summary.realization_rate.value)}, conformité ${percent(row.summary.conformity_rate.value)}`,
    )
    .join(' ; ');

  return (
    <figure className="panel mx-0 mt-0 p-5" data-testid="trend-chart">
      <figcaption className="flex flex-wrap items-baseline justify-between gap-3">
        <span className="text-sm font-medium">Réalisation et conformité par exercice</span>
        <span className="flex gap-4 text-xs text-[var(--color-text-secondary)]">
          {SERIES.map((series) => (
            <span key={series.key} className="inline-flex items-center gap-1.5">
              <span
                className="inline-block size-2.5 rounded-sm"
                style={{ background: series.color }}
                aria-hidden
              />
              {series.label}
            </span>
          ))}
        </span>
      </figcaption>

      {ordered.length === 0 ? (
        <p className="mt-6 text-sm text-[var(--color-text-secondary)]">
          Aucun exercice à afficher.
        </p>
      ) : (
        <div className="mt-6 flex gap-3" role="img" aria-label={description}>
          <div
            className="relative w-9 shrink-0 text-right text-[11px] tabular-nums text-[var(--color-text-secondary)]"
            style={{ height: PLOT_HEIGHT }}
            aria-hidden
          >
            {TICKS.map((tick) => (
              <span
                key={tick}
                className="absolute right-0 -translate-y-1/2"
                style={{ top: PLOT_HEIGHT * (1 - tick / 100) }}
              >
                {tick} %
              </span>
            ))}
          </div>
          <div className="min-w-0 flex-1">
            <div className="relative" style={{ height: PLOT_HEIGHT }}>
              {TICKS.map((tick) => (
                <div
                  key={tick}
                  className={`absolute inset-x-0 border-t ${tick === 0 ? 'border-[var(--color-text-secondary)]/40' : 'border-dashed border-[var(--color-border-brand)]'}`}
                  style={{ top: PLOT_HEIGHT * (1 - tick / 100) }}
                  aria-hidden
                />
              ))}
              <div className="absolute inset-0 flex justify-around">
                {ordered.map((row) => {
                  const showValues = row.plan_id === last || row.plan_id === active;
                  return (
                    <div
                      key={row.plan_id}
                      className={`relative flex h-full max-w-40 flex-1 items-end justify-center gap-[2px] rounded-md ${row.plan_id === active ? 'bg-[var(--color-brand-primary)]/5' : ''}`}
                    >
                      <button
                        type="button"
                        className="absolute inset-0 z-[1] cursor-default rounded-md outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-brand-primary)]"
                        aria-label={`${row.name} : réalisation ${percent(row.summary.realization_rate.value)}, conformité ${percent(row.summary.conformity_rate.value)}`}
                        onMouseEnter={() => setActive(row.plan_id)}
                        onMouseLeave={() => setActive(null)}
                        onFocus={() => setActive(row.plan_id)}
                        onBlur={() => setActive(null)}
                      />
                      {SERIES.map((series) => {
                        const value = row.summary[series.key].value;
                        const height = value === null ? 0 : Math.max(value * PLOT_HEIGHT, 2);
                        return (
                          <div
                            key={series.key}
                            className="relative flex w-7 flex-col items-center justify-end"
                          >
                            {showValues && value !== null ? (
                              <span className="mb-1 text-[11px] font-medium tabular-nums">
                                {percent(value)}
                              </span>
                            ) : null}
                            <div
                              className="w-full rounded-t-[4px]"
                              style={{ height, background: series.color }}
                            />
                          </div>
                        );
                      })}
                      {row.plan_id === active ? (
                        <div
                          role="tooltip"
                          className="pointer-events-none absolute bottom-full z-10 mb-2 w-max rounded-md border border-[var(--color-border-brand)] bg-white px-3 py-2 text-xs shadow-lg"
                        >
                          <p className="font-medium">{row.name}</p>
                          {SERIES.map((series) => {
                            const rate = row.summary[series.key];
                            return (
                              <p
                                key={series.key}
                                className="flex items-center gap-1.5 tabular-nums"
                              >
                                <span
                                  className="inline-block size-2 rounded-sm"
                                  style={{ background: series.color }}
                                  aria-hidden
                                />
                                {series.label} : {percent(rate.value)} ({rate.numerator}/
                                {rate.denominator})
                              </p>
                            );
                          })}
                          <p className="text-[var(--color-text-secondary)] tabular-nums">
                            {row.summary.counts.total} occurrences
                          </p>
                        </div>
                      ) : null}
                    </div>
                  );
                })}
              </div>
            </div>
            <div className="mt-2 flex justify-around" aria-hidden>
              {ordered.map((row) => (
                <div key={row.plan_id} className="max-w-40 flex-1 text-center">
                  <p className="text-sm font-medium tabular-nums">{row.year}</p>
                  <p className="text-[11px] tabular-nums text-[var(--color-text-secondary)]">
                    {row.summary.counts.total} occurrences
                  </p>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}
    </figure>
  );
}
