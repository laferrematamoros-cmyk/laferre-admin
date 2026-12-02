'use client';

import { useCallback, useRef, useState } from 'react';
import type { TodayRow } from '@/lib/today';
import { remindResult, type RemindPhase } from '@/lib/remind-result';
import { IconBell, IconCheck } from '@/components/panel/icons';
import h from './hoy.module.css';

type Phase = RemindPhase;
export interface Remind {
  send: (r: TodayRow) => void;
  state: { id: string; phase: Phase; text: string } | null;
}

/** Manda el recordatorio a las personas asignadas (o a toda la empresa si es general
 *  o nadie tiene su teléfono registrado) y dice a cuántos celulares les llegó. */
export function useRemind(companyId: string | undefined): Remind {
  const [state, setState] = useState<Remind['state']>(null);
  const busy = useRef(false);

  const send = useCallback(async (r: TodayRow) => {
    if (!companyId || busy.current) return;
    busy.current = true;
    setState({ id: r.id, phase: 'sending', text: 'Enviando…' });
    let next: NonNullable<Remind['state']>;
    try {
      const res = await fetch('/api/push', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title: `🔔 ${r.title}`,
          // Una opcional recibe el mismo texto que una normal (no se les dice que es opcional).
          body: r.status === 'overdue'
            ? `Ya pasó la hora límite (${r.limit}). Márcala en cuanto la hagas.`
            : `Vence a las ${r.limit}. Que no se te pase.`,
          companyId,
          employeeIds: r.assignedIds,
        }),
      });
      const j = await res.json().catch(() => ({}));
      next = { id: r.id, ...remindResult(res.ok, j) };
    } catch {
      next = { id: r.id, phase: 'error', text: 'No se pudo avisar' };
    }
    busy.current = false;
    setState(next);
    // El error se queda más tiempo: es lo que hay que alcanzar a leer.
    setTimeout(() => setState(s => (s && s.id === r.id && s.phase !== 'sending' ? null : s)), next.phase === 'error' ? 6000 : 3500);
  }, [companyId]);

  return { send, state };
}

export default function RemindButton({ row, remind }: { row: TodayRow; remind: Remind }) {
  if (row.status === 'done' || row.status === 'doneLate') return null;
  const mine = remind.state?.id === row.id ? remind.state : null;
  const cls = mine?.phase === 'sent' ? h.remindSent : mine?.phase === 'error' ? h.remindErr : '';
  return (
    <button
      type="button"
      className={`${h.remind} ${cls}`}
      disabled={mine?.phase === 'sending'}
      onClick={e => { e.stopPropagation(); remind.send(row); }}
      onKeyDown={e => e.stopPropagation()}
      aria-label={`Recordar: ${row.title}`}
      title={row.assignedIds.length ? `Le llega a ${row.assignee}` : 'Le llega a todos los teléfonos de la empresa'}
    >
      {mine?.phase === 'sent' ? <IconCheck size={13} /> : <IconBell size={14} />}
      <span>{mine ? mine.text : 'Recordar'}</span>
    </button>
  );
}
