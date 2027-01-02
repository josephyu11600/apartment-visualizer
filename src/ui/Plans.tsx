/** All apartments kept in this browser and the plans for each: start, open, rename and delete them. */
import { Check, Pencil, Trash2 } from 'lucide-react';
import { useEffect, useState, type FormEvent } from 'react';
import type { SavedPlan } from '../lib/library';
import { Dialog } from './Dialog';
import { deleteApartment, deletePlan, newPlan, openPlan, renamePlan, savePlan, useLibrary } from './library';
import { useUi } from './uiStore';

const when = new Intl.DateTimeFormat(undefined, { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });

export function Plans() {
  const open = useUi((s) => s.plansOpen);
  return open ? <Panel /> : null;
}

function Panel() {
  const { apartments, plans, apartmentId, planId } = useLibrary();
  const [name, setName] = useState('');
  /** What is being renamed or about to be deleted. */
  const [asking, setAsking] = useState<{ id: string; what: 'rename' | 'delete' } | null>(null);
  useEffect(() => { void savePlan(true); }, []);
  const close = () => useUi.getState().set({ plansOpen: false });
  const current = plans.find((p) => p.id === planId);
  const create = (empty: boolean) => { close(); void newPlan(name, empty); };
  const submit = (event: FormEvent) => { event.preventDefault(); create(false); };
  const home = apartments.find((a) => a.id === apartmentId);
  const ordered = home ? [home, ...apartments.filter((a) => a !== home)] : apartments;

  const row = (plan: SavedPlan) => (
    <li key={plan.id}>
      {asking?.id === plan.id && asking.what === 'rename' ? <Rename plan={plan} done={() => setAsking(null)} /> : (
        <>
          <button className="layout" aria-label={`Open ${plan.name}`} aria-current={plan.id === planId || undefined} onClick={() => { close(); void openPlan(plan.id); }}>
            {plan.picture ? <img src={plan.picture} alt="" /> : <span className="blank" />}
            <span><b>{plan.name}</b><small>{plan.id === planId ? 'Open now, saved' : `Changed ${when.format(plan.savedAt)}`}</small></span>
            {plan.id === planId && <Check aria-hidden />}
          </button>
          <button className="ib" aria-label={`Rename ${plan.name}`} onClick={() => setAsking({ id: plan.id, what: 'rename' })}><Pencil /></button>
          <button className="ib danger" aria-label={`Delete ${plan.name}`} onClick={() => setAsking({ id: plan.id, what: 'delete' })}><Trash2 /></button>
          {asking?.id === plan.id && <Ask text="Delete this plan for good?" cancel={() => setAsking(null)} go={() => { setAsking(null); void deletePlan(plan.id); }} />}
        </>
      )}
    </li>
  );

  return (
    <Dialog title="Apartments and plans" onClose={close}>
      <form onSubmit={submit}>
        <label className="field">
          <span>New plan for {home?.name ?? 'this apartment'}</span>
          <input placeholder="Name, such as Sofa by the window" value={name} maxLength={60} onChange={(e) => setName(e.target.value)} />
        </label>
        <div className="save-row">
          <button className="btn primary" disabled={!current}>Copy this plan</button>
          <button type="button" className="btn" disabled={!current} onClick={() => create(true)}>Start empty</button>
        </div>
      </form>
      {ordered.map((a) => (
        <section key={a.id} className="apartment">
          <h3>
            <span>{a.name}</span>
            {a.id !== apartmentId && <button className="ib small danger" aria-label={`Delete ${a.name} and its plans`} onClick={() => setAsking({ id: a.id, what: 'delete' })}><Trash2 /></button>}
          </h3>
          {asking?.id === a.id && <Ask text="Delete this apartment and all its plans for good?" cancel={() => setAsking(null)} go={() => { setAsking(null); void deleteApartment(a.id); }} />}
          <ul className="layouts">{plans.filter((p) => p.apartmentId === a.id).map(row)}</ul>
        </section>
      ))}
      <p className="muted">Kept in this browser, on this device. Save a project file to back one up or move it.</p>
    </Dialog>
  );
}

function Ask({ text, cancel, go }: { text: string; cancel(): void; go(): void }) {
  return (
    <div className="ask" role="alert">
      <span>{text}</span>
      <button className="btn small" onClick={cancel}>Cancel</button>
      <button className="btn small" onClick={go}>Delete</button>
    </div>
  );
}

function Rename({ plan, done }: { plan: SavedPlan; done(): void }) {
  const [name, setName] = useState(plan.name);
  return (
    <form className="rename" onSubmit={(e) => { e.preventDefault(); renamePlan(plan.id, name); done(); }}>
      <input autoFocus aria-label="Plan name" value={name} maxLength={60} onChange={(e) => setName(e.target.value)} onFocus={(e) => e.target.select()} />
      <button type="button" className="btn small" onClick={done}>Cancel</button>
      <button className="btn small primary">Rename</button>
    </form>
  );
}
