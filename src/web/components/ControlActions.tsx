import { useState } from 'react';
import type { ControlDto } from '../../shared/schemas';
import { ApiClientError, api } from '../lib/api';
import { usePlan } from '../lib/plan-context';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';

function describe(cause: unknown): { message: string; fields: Record<string, string[]> } {
  if (cause instanceof ApiClientError) {
    return { message: `${cause.code} — ${cause.message}`, fields: cause.fields };
  }
  return { message: String(cause), fields: {} };
}

const TEXT_FIELDS = [
  { key: 'title', label: 'Titre', multiline: false },
  { key: 'reference', label: 'Référence', multiline: false },
  { key: 'domain', label: 'Domaine', multiline: false },
  { key: 'owner_name', label: 'Responsable', multiline: false },
  { key: 'description', label: 'Description', multiline: true },
  { key: 'method', label: 'Méthode', multiline: true },
  { key: 'expected_evidence', label: 'Preuve attendue', multiline: true },
] as const;

type TextKey = (typeof TEXT_FIELDS)[number]['key'];

/** Edits the control definition (PATCH). Code and planning have their own flows. */
export function EditControlDialog({
  planId,
  control,
  onSaved,
}: {
  planId: string;
  control: ControlDto;
  onSaved: (control: ControlDto) => void;
}) {
  const { referentials } = usePlan();
  const [open, setOpen] = useState(false);
  const [values, setValues] = useState<Record<TextKey, string>>(() => pick(control));
  const [selected, setSelected] = useState<string[]>(control.referentials);
  const [error, setError] = useState<{ message: string; fields: Record<string, string[]> } | null>(
    null,
  );

  function pick(source: ControlDto): Record<TextKey, string> {
    return {
      title: source.title,
      reference: source.reference,
      domain: source.domain,
      owner_name: source.owner_name ?? '',
      description: source.description,
      method: source.method ?? '',
      expected_evidence: source.expected_evidence ?? '',
    };
  }

  async function save() {
    setError(null);
    try {
      const updated = await api.patch<ControlDto>(
        `/api/v1/plans/${planId}/controls/${control.id}`,
        {
          ...values,
          referentials: selected,
        },
      );
      setOpen(false);
      onSaved(updated);
    } catch (cause) {
      setError(describe(cause));
    }
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (next) {
          setValues(pick(control));
          setSelected(control.referentials);
          setError(null);
        }
      }}
    >
      <DialogTrigger asChild>
        <Button variant="outline">Modifier la définition</Button>
      </DialogTrigger>
      <DialogContent className="max-h-[85vh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>Modifier la définition</DialogTitle>
          <DialogDescription>
            Le code et le planning se changent séparément (duplication, aperçu de planning). La
            modification est journalisée.
          </DialogDescription>
        </DialogHeader>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          {TEXT_FIELDS.map((field) => (
            <div key={field.key} className={field.multiline ? 'sm:col-span-2' : undefined}>
              <Label htmlFor={`edit-${field.key}`}>{field.label}</Label>
              {field.multiline ? (
                <textarea
                  id={`edit-${field.key}`}
                  className="min-h-20 w-full rounded-md border border-[var(--color-border-brand)] p-2 text-sm"
                  value={values[field.key]}
                  onChange={(event) => setValues({ ...values, [field.key]: event.target.value })}
                />
              ) : (
                <Input
                  id={`edit-${field.key}`}
                  value={values[field.key]}
                  onChange={(event) => setValues({ ...values, [field.key]: event.target.value })}
                />
              )}
              {error?.fields[field.key] ? (
                <p className="text-xs text-red-700">{error.fields[field.key]?.join(', ')}</p>
              ) : null}
            </div>
          ))}
          <fieldset className="sm:col-span-2">
            <legend className="text-sm font-medium">Référentiels</legend>
            <div className="mt-1 flex flex-wrap gap-3">
              {referentials.map((entry) => (
                <label key={entry.slug} className="flex items-center gap-1 text-sm">
                  <input
                    type="checkbox"
                    checked={selected.includes(entry.slug)}
                    onChange={(event) =>
                      setSelected((current) =>
                        event.target.checked
                          ? [...current, entry.slug]
                          : current.filter((slug) => slug !== entry.slug),
                      )
                    }
                  />
                  {entry.label}
                </label>
              ))}
            </div>
          </fieldset>
        </div>
        {error ? (
          <p className="text-sm text-red-700" role="alert">
            {error.message}
          </p>
        ) : null}
        <div className="flex justify-end gap-2">
          <Button variant="outline" onClick={() => setOpen(false)}>
            Annuler
          </Button>
          <Button onClick={() => void save()}>Enregistrer</Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}

/** Duplicates the control under a new code (POST .../duplicate). */
export function DuplicateControlDialog({
  planId,
  control,
  onDuplicated,
}: {
  planId: string;
  control: ControlDto;
  onDuplicated: (control: ControlDto) => void;
}) {
  const [open, setOpen] = useState(false);
  const [code, setCode] = useState('');
  const [error, setError] = useState<string | null>(null);

  async function duplicate() {
    setError(null);
    try {
      const result = await api.post<{ control: ControlDto }>(
        `/api/v1/plans/${planId}/controls/${control.id}/duplicate`,
        { new_code: code },
      );
      setOpen(false);
      onDuplicated(result.control);
    } catch (cause) {
      setError(describe(cause).message);
    }
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (next) {
          setCode('');
          setError(null);
        }
      }}
    >
      <DialogTrigger asChild>
        <Button variant="outline">Dupliquer</Button>
      </DialogTrigger>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Dupliquer {control.code}</DialogTitle>
          <DialogDescription>
            Crée un nouveau contrôle avec la même définition et le même planning.
          </DialogDescription>
        </DialogHeader>
        <div>
          <Label htmlFor="duplicate-code">Nouveau code</Label>
          <Input
            id="duplicate-code"
            value={code}
            onChange={(event) => setCode(event.target.value)}
          />
        </div>
        {error ? (
          <p className="text-sm text-red-700" role="alert">
            {error}
          </p>
        ) : null}
        <div className="flex justify-end gap-2">
          <Button variant="outline" onClick={() => setOpen(false)}>
            Annuler
          </Button>
          <Button disabled={code.trim() === ''} onClick={() => void duplicate()}>
            Dupliquer
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
