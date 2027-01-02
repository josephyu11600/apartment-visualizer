import { Menu } from '@base-ui/react/menu';
import { Check, ChevronDown, Download, House, LayoutGrid, Plus, Save, Settings2, Upload } from 'lucide-react';
import { useRef } from 'react';
import { useStore } from '../store';
import { useUi } from './uiStore';
import { openApartment, openPlan, openSample, SAMPLES, useLibrary } from './library';
import { exportApartment, openFile, saveProject } from './session';

export function ProjectMenu() {
  const name = useStore((s) => s.apartment?.name);
  const { apartments, plans, apartmentId, planId } = useLibrary();
  const title = apartments.find((a) => a.id === apartmentId)?.name ?? name;
  const plan = plans.find((p) => p.id === planId);
  const manage = () => useUi.getState().set({ plansOpen: true });
  const picker = useRef<HTMLInputElement>(null);
  const pick = () => picker.current?.click();

  return (
    <div className="project glass">
      <Menu.Root modal={false}>
        <Menu.Trigger className="btn ghost pill" aria-label={`${title ?? 'No apartment open'}${plan ? `, ${plan.name}` : ''}: switch plan or apartment`}>
          <House />
          <span className="project-name"><b>{title ?? 'No apartment open'}</b>{plan && <small>{plan.name}</small>}</span>
          <ChevronDown className="chev" />
        </Menu.Trigger>
        <Menu.Portal>
          <Menu.Positioner className="layer" sideOffset={10} align="start" collisionPadding={8}>
            <Menu.Popup className="glass pop menu">
              {apartmentId && (
                <Menu.Group>
                  <Menu.GroupLabel className="menu-label">Plans for this apartment</Menu.GroupLabel>
                  {plans.filter((p) => p.apartmentId === apartmentId).map((p) => (
                    <Menu.Item key={p.id} className="menu-item" aria-current={p.id === planId || undefined} onClick={() => void openPlan(p.id)}>
                      <LayoutGrid /><span className="menu-text">{p.name}</span>{p.id === planId && <span className="end"><Check aria-label="Open now" /></span>}
                    </Menu.Item>
                  ))}
                  <Menu.Item className="menu-item" onClick={manage}><Plus />New plan…</Menu.Item>
                </Menu.Group>
              )}
              <Menu.Separator className="menu-sep" />
              <Menu.Group>
                <Menu.GroupLabel className="menu-label">Apartments</Menu.GroupLabel>
                {apartments.map((a) => (
                  <Menu.Item key={a.id} className="menu-item" aria-current={a.id === apartmentId || undefined} onClick={() => void openApartment(a.id)}>
                    <House /><span className="menu-text">{a.name}</span>{a.id === apartmentId && <span className="end"><Check aria-label="Open now" /></span>}
                  </Menu.Item>
                ))}
                {SAMPLES.filter((s) => !apartments.some((a) => a.sample === s.id)).map((sample) => (
                  <Menu.Item key={sample.id} className="menu-item" onClick={() => void openSample(sample)}>
                    <House /><span className="menu-text">{sample.name}</span><span className="end muted">Sample</span>
                  </Menu.Item>
                ))}
                <Menu.Item className="menu-item" onClick={pick}><Plus />Add apartment file…</Menu.Item>
              </Menu.Group>
              <Menu.Separator className="menu-sep" />
              <Menu.Item className="menu-item" onClick={manage}><Settings2 />Rename or delete…</Menu.Item>
              <Menu.Item className="menu-item" disabled={!name} onClick={() => void saveProject()}><Save />Save project file</Menu.Item>
              <Menu.Item className="menu-item" onClick={pick}><Upload />Open project file…</Menu.Item>
              <Menu.Item className="menu-item" disabled={!name} onClick={exportApartment}><Download />Export apartment</Menu.Item>
            </Menu.Popup>
          </Menu.Positioner>
        </Menu.Portal>
      </Menu.Root>
      <input
        ref={picker}
        type="file"
        accept=".json,application/json"
        hidden
        onChange={(e) => {
          const file = e.target.files?.[0];
          e.target.value = '';
          if (file) void openFile(file);
        }}
      />
    </div>
  );
}
