'use client';

import { useCallback, useEffect, useState } from 'react';
import AdminShell from '@/components/AdminShell';
import { useCompany } from '@/lib/company-context';
import { IconAlert, IconCheck, IconPlus } from '@/components/panel/icons';
import s from '@/components/panel/panel.module.css';
import u from '@/components/urgente/urg.module.css';
import v from '@/components/avisos/avisos.module.css';
import {
  noticeOn, noticeDayNumbers, datesLabel, rangeLine, ruleLabel, ackSummary, cleanNotice,
  NOTICE_TIME_MIN, NOTICE_TIME_MAX, type ScheduledNotice, type NoticeEmployee,
} from '@/lib/notices';
import { loadNotices, saveNotice, setNoticeActive, deleteNotice, type NoticeAckRow, type Result } from './actions';

/** Mientras un aviso esté corriendo hoy, la pantalla se actualiza sola (para ver quién ya picó "Enterado"). */
const LIVE_MS = 30_000;

interface Draft { title: string; body: string; company_id: string | null; last_days: number; notify_day_before: boolean; notify_time: string }
const EMPTY: Draft = { title: '', body: '', company_id: null, last_days: 2, notify_day_before: true, notify_time: '08:00' };

const hhmm = (iso: string) => new Date(iso).toLocaleTimeString('es-MX', { timeZone: 'America/Matamoros', hour: '2-digit', minute: '2-digit', hour12: false });

/** "Próximo: 30 y 31 de diciembre · notificación el 29". `today` siempre está antes o dentro del aviso de su mes. */
function nextLine(n: ScheduledNotice, today: string): string {
  const first = noticeDayNumbers(n.last_days, today)[0];
  return `Próximo: ${datesLabel(n.last_days, today)}${n.notify_day_before ? ` · notificación desde el día ${first - 1}` : ''}`;
}

export default function AvisosPage() {
  const { current: company, companies } = useCompany();
  const [data, setData] = useState<{ missingSql: boolean; today: string; own: string | null; notices: ScheduledNotice[]; acks: NoticeAckRow[]; employees: NoticeEmployee[] } | null>(null);
  const [error, setError] = useState<string | null>(null);            // no se pudo leer (se quita al volver a leer)
  const [actionError, setActionError] = useState<string | null>(null); // no se pudo pausar/eliminar (se queda hasta el siguiente intento)
  const [form, setForm] = useState<{ id: string | null; draft: Draft } | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [confirmId, setConfirmId] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!company) return;
    const r = await loadNotices(company.id);
    if (!r.ok) { setError(r.error); return; }
    setError(null);
    setData(r);
  }, [company]);

  useEffect(() => { load(); }, [load]);

  const liveCount = (data?.notices ?? []).filter(n => n.is_active && noticeOn(n.last_days, data!.today)).length;
  useEffect(() => {
    if (!liveCount) return;
    const t = setInterval(load, LIVE_MS);
    return () => clearInterval(t);
  }, [liveCount, load]);

  // Al volver a la pestaña (p. ej. el panel se quedó abierto desde ayer) se vuelve a leer: así aparece el "Hoy".
  useEffect(() => {
    const onShow = () => { if (document.visibilityState === 'visible') load(); };
    document.addEventListener('visibilitychange', onShow);
    return () => document.removeEventListener('visibilitychange', onShow);
  }, [load]);

  const storeName = (id: string | null) => id === null ? 'Las dos tiendas' : (companies.find(c => c.id === id)?.name ?? 'Tienda');

  function openNew() {
    setFormError(null);
    setForm({ id: null, draft: { ...EMPTY, company_id: data?.own ?? null } });
  }
  function openEdit(n: ScheduledNotice) {
    setFormError(null);
    setForm({ id: n.id, draft: { title: n.title, body: n.body ?? '', company_id: n.company_id, last_days: n.last_days, notify_day_before: n.notify_day_before, notify_time: n.notify_time.slice(0, 5) } });
  }
  const setDraft = (p: Partial<Draft>) => setForm(f => f && { ...f, draft: { ...f.draft, ...p } });

  async function save() {
    if (!form) return;
    // Misma validación que el servidor, para avisar antes de mandar (el servidor vuelve a revisar).
    const c = cleanNotice(form.draft, data?.own ?? null);
    if (!c.ok) { setFormError(c.error); return; }
    setBusy('form');
    setFormError(null);
    const r = await saveNotice(form.draft, form.id);
    setBusy(null);
    if (!r.ok) { setFormError(`No se pudo guardar: ${r.error}`); return; }
    setForm(null);
    await load();
  }

  async function run(id: string, fn: () => Promise<Result>) {
    setBusy(id);
    setActionError(null);
    const r = await fn();
    await load();
    // Después de leer, para que la lectura no lo borre.
    if (!r.ok) setActionError(`No se pudo: ${r.error}`);
    setBusy(null);
    setConfirmId(null);
  }

  const today = data?.today ?? '';
  const d = form?.draft;
  /** El primer día del aviso en este mes ("YYYY-MM-DD"), para la vista previa. */
  const firstDay = today && d ? `${today.slice(0, 8)}${String(noticeDayNumbers(d.last_days, today)[0]).padStart(2, '0')}` : '';

  return (
    <AdminShell>
      <div className={s.page}>
        <header className={s.top}>
          <div>
            <div className={s.eyebrow}><i />{company?.name ?? 'Actividades'} · Actividades</div>
            <h1 className={s.title}>Avisos</h1>
            <div className={s.sub}>Avisos que se repiten cada mes en el teléfono de todos, como «NO se factura» en el cierre.</div>
          </div>
          {data && !data.missingSql && !form && (
            <button type="button" className={`${u.btn} ${u.dark}`} onClick={openNew}><IconPlus size={14} /> Nuevo aviso</button>
          )}
        </header>

        <div className={s.content}>
          {error && <div className={s.error} role="alert">{error}</div>}
          {actionError && <div className={s.error} role="alert">{actionError}</div>}

          {data?.missingSql && (
            <section className={`${s.card} ${v.missing}`}>
              <b>Falta correr el SQL 016</b>
              <span>Para usar los avisos, corre <code>supabase/016_avisos_programados.sql</code> en el editor de Supabase. Ya trae el aviso «NO se factura».</span>
            </section>
          )}

          {form && d && (
            <section className={`${s.card} ${v.form}`} aria-label={form.id ? 'Editar aviso' : 'Nuevo aviso'}>
              <div className={u.newHead}><span className={u.siren}><IconAlert size={18} /></span><b>{form.id ? 'Editar aviso' : 'Nuevo aviso'}</b></div>
              <div className={v.grid}>
                <label className={v.field}>
                  <span>Título</span>
                  <input className={u.input} value={d.title} maxLength={80} placeholder="Ej. NO se factura" onChange={e => setDraft({ title: e.target.value })} />
                </label>
                <label className={v.field}>
                  <span>Mensaje <em>(opcional)</em></span>
                  <textarea className={`${u.input} ${v.area}`} value={d.body} maxLength={200} rows={2} placeholder="Ej. Cierre de mes. Se vuelve a facturar el día 1." onChange={e => setDraft({ body: e.target.value })} />
                </label>
                <label className={v.field}>
                  <span>Tienda</span>
                  <select className={u.input} value={d.company_id ?? ''} disabled={!!data?.own} onChange={e => setDraft({ company_id: e.target.value || null })}>
                    {!data?.own && <option value="">Las dos tiendas</option>}
                    {companies.filter(c => !data?.own || c.id === data.own).map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
                  </select>
                </label>
                <div className={v.field}>
                  <span>Días</span>
                  <div className={v.seg} role="radiogroup" aria-label="Días al final del mes">
                    {[1, 2, 3].map(n => (
                      <button key={n} type="button" role="radio" aria-checked={d.last_days === n} className={d.last_days === n ? v.segOn : ''} onClick={() => setDraft({ last_days: n })}>
                        {n === 1 ? 'Último día' : `Últimos ${n}`}
                      </button>
                    ))}
                  </div>
                </div>
                <label className={v.field}>
                  <span>Hora de la notificación</span>
                  <input className={u.input} type="time" value={d.notify_time} min={NOTICE_TIME_MIN} max={NOTICE_TIME_MAX} step={300} onChange={e => setDraft({ notify_time: e.target.value })} />
                </label>
                <label className={v.check}>
                  <input type="checkbox" checked={d.notify_day_before} onChange={e => setDraft({ notify_day_before: e.target.checked })} />
                  <span>Avisar también un día antes</span>
                </label>
              </div>

              {firstDay && (
                <div className={v.previewWrap}>
                  <span className={v.previewLbl}>Así se verá en el teléfono el día {Number(firstDay.slice(8))}</span>
                  <div className={v.preview}>
                    <span className={v.pIcon}><IconAlert size={16} /></span>
                    <div>
                      <small>HOY</small>
                      <b>{d.title.trim() || 'Título del aviso'}</b>
                      <p>{rangeLine(firstDay)} · {datesLabel(d.last_days, firstDay)}</p>
                      {d.body.trim() && <p>{d.body.trim()}</p>}
                      <i>Enterado</i>
                    </div>
                  </div>
                </div>
              )}

              {formError && <div className={s.error} role="alert">{formError}</div>}
              <div className={v.actions}>
                <button type="button" className={`${u.btn} ${u.dark}`} disabled={busy === 'form'} onClick={save}>{busy === 'form' ? 'Guardando…' : 'Guardar'}</button>
                <button type="button" className={u.btn} onClick={() => setForm(null)}>Cancelar</button>
              </div>
            </section>
          )}

          {!data ? (
            !error && <p className={s.loading}>Cargando avisos…</p>
          ) : (
            <>
              {data.notices.map(n => {
                const live = n.is_active && noticeOn(n.last_days, today);
                const sum = live ? ackSummary(n, data.employees, data.acks.filter(k => k.notice_id === n.id)) : null;
                const total = sum ? sum.seen.length + sum.missing.length : 0;
                const editable = !data.own || n.company_id === data.own;
                return (
                  <section key={n.id} className={`${s.card} ${v.notice} ${live ? u.live : ''} ${n.is_active ? '' : v.paused}`}>
                    <div className={v.head}>
                      <div className={v.headText}>
                        <div className={v.tags}>
                          {live && <span className={u.pulse}>Hoy</span>}
                          {!n.is_active && <span className={`${u.chip} ${u.waiting}`}>En pausa</span>}
                          <span className={`${u.chip} ${v.store}`}>{storeName(n.company_id)}</span>
                        </div>
                        <b>{n.title}</b>
                        {n.body && <p>{n.body}</p>}
                        <small>{ruleLabel(n)}{n.is_active && !live ? ` · ${nextLine(n, today)}` : ''}</small>
                      </div>
                      {editable && (
                        <div className={v.btns}>
                          <button type="button" className={u.btn} onClick={() => openEdit(n)}>Editar</button>
                          <button type="button" className={u.btn} disabled={busy === n.id} onClick={() => run(n.id, () => setNoticeActive(n.id, !n.is_active))}>
                            {busy === n.id ? 'Guardando…' : n.is_active ? 'Pausar' : 'Reanudar'}
                          </button>
                          <button type="button" className={`${u.btn} ${u.danger}`} onClick={() => setConfirmId(n.id)}>Eliminar</button>
                        </div>
                      )}
                    </div>

                    {sum && (
                      <>
                        <div className={u.progress}>
                          <span>Enterados <b>{sum.seen.length} de {total}</b>{total > 0 && sum.missing.length === 0 ? ': ya lo vieron todos' : ''}</span>
                          <div className={u.bar}><i style={{ width: `${total ? (sum.seen.length / total) * 100 : 0}%` }} /></div>
                        </div>
                        {sum.seen.length > 0 && (
                          <div className={u.group}>
                            <span>Ya lo vieron</span>
                            <div className={u.people}>{sum.seen.map(p => <span key={p.id} className={`${u.chip} ${u.seen}`}><IconCheck size={12} />{p.name} · {hhmm(p.at)}</span>)}</div>
                          </div>
                        )}
                        {sum.missing.length > 0 && (
                          <div className={u.group}>
                            <span>Faltan</span>
                            <div className={u.people}>{sum.missing.map(p => <span key={p.id} className={`${u.chip} ${u.waiting}`}>{p.name}</span>)}</div>
                          </div>
                        )}
                      </>
                    )}

                    {confirmId === n.id && (
                      <div className={u.confirm} role="alert">
                        <span>¿Eliminar «{n.title}»? Ya no saldrá en los teléfonos.</span>
                        <div className={u.confirmBtns}>
                          <button type="button" className={`${u.btn} ${u.danger}`} disabled={busy === n.id} onClick={() => run(n.id, () => deleteNotice(n.id))}>
                            {busy === n.id ? 'Eliminando…' : 'Sí, eliminar'}
                          </button>
                          <button type="button" className={u.btn} onClick={() => setConfirmId(null)}>Cancelar</button>
                        </div>
                      </div>
                    )}
                  </section>
                );
              })}
              {!data.missingSql && data.notices.length === 0 && !form && <p className={s.foot}>Todavía no hay avisos. Crea uno con «Nuevo aviso».</p>}
              {!data.missingSql && data.notices.length > 0 && (
                <p className={s.foot}>Los días del aviso sale una franja en el Inicio del teléfono con el botón «Enterado», y llega una notificación a la hora indicada (y un día antes, si se pidió). No cuenta en Reportes.</p>
              )}
            </>
          )}
        </div>
      </div>
    </AdminShell>
  );
}
