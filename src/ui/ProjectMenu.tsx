import { Menu } from '@base-ui/react/menu';
import { ChevronDown, Download, FolderOpen, House, LayoutGrid, Save, Upload } from 'lucide-react';
import { useRef } from 'react';
import { useStore } from '../store';
import { useUi } from './uiStore';
import { exportApartment, openFile, requestSample, SAMPLES, saveProject } from './session';

export function ProjectMenu() {
  const name = useStore((s) => s.apartment?.name);
  const picker = useRef<HTMLInputElement>(null);
  const pick = () => picker.current?.click();

  return (
    <div className="project glass">
      <Menu.Root modal={false}>
        <Menu.Trigger className="btn ghost pill" aria-label={`${name ?? 'No apartment open'}: apartment and project files`}>
          <House />
          <span className="project-name">{name ?? 'No apartment open'}</span>
          <ChevronDown className="chev" />
        </Menu.Trigger>
        <Menu.Portal>
          <Menu.Positioner className="layer" sideOffset={10} align="start" collisionPadding={8}>
            <Menu.Popup className="glass pop menu">
              <Menu.Item className="menu-item" disabled={!name} onClick={() => useUi.getState().set({ layoutsOpen: true })}><LayoutGrid />My layouts…</Menu.Item>
              <Menu.Separator className="menu-sep" />
              <Menu.Item className="menu-item" onClick={pick}><FolderOpen />Open apartment file…</Menu.Item>
              <Menu.Separator className="menu-sep" />
              <Menu.Item className="menu-item" disabled={!name} onClick={() => void saveProject()}><Save />Save project file</Menu.Item>
              <Menu.Item className="menu-item" onClick={pick}><Upload />Open project file…</Menu.Item>
              <Menu.Separator className="menu-sep" />
              <Menu.Item className="menu-item" disabled={!name} onClick={exportApartment}><Download />Export apartment</Menu.Item>
              <Menu.Separator className="menu-sep" />
              <Menu.Group>
                <Menu.GroupLabel className="menu-label">Samples</Menu.GroupLabel>
                {SAMPLES.map((sample) => (
                  <Menu.Item key={sample.file} className="menu-item" onClick={() => requestSample(sample)}><House />{sample.name}</Menu.Item>
                ))}
              </Menu.Group>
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
