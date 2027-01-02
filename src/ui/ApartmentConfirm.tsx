/** Asked when an opened apartment has the name of one already in the list, but isn't the same. */
import { Dialog } from './Dialog';
import { addApartment } from './library';
import { useUi } from './uiStore';

export function ApartmentConfirm() {
  const arrival = useUi((s) => s.arrival);
  if (!arrival) return null;
  const close = () => useUi.getState().set({ arrival: null });
  const answer = (choice: 'update' | 'separate') => { close(); void addApartment(arrival, choice).then(() => useUi.getState().set({ notice: `Opened "${arrival.apartment.name}".` })); };
  return (
    <Dialog title={`You already have "${arrival.namesake?.name}"`} onClose={close}>
      <p>This file is different. If it is a corrected version, update the apartment: its plans stay, with the furniture where it was. Otherwise add it as an apartment of its own.</p>
      <div className="actions stack">
        <button className="btn" onClick={close}>Cancel</button>
        <button className="btn" onClick={() => answer('separate')}>Add separately</button>
        <button className="btn primary" autoFocus onClick={() => answer('update')}>Update it</button>
      </div>
    </Dialog>
  );
}
