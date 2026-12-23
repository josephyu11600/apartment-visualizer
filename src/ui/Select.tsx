import { Select as Base } from '@base-ui/react/select';
import { Check, ChevronDown } from 'lucide-react';

export function Select<T extends string>({ label, value, options, onChange }: { label: string; value: T; options: readonly (readonly [NoInfer<T>, string])[]; onChange(value: NoInfer<T>): void }) {
  return (
    <div className="field">
      <span aria-hidden="true">{label}</span>
      <Base.Root value={value} items={options.map(([v, text]) => ({ value: v, label: text }))} onValueChange={(v) => v !== null && onChange(v as T)}>
        <Base.Trigger className="select" aria-label={label}>
          <Base.Value />
          <Base.Icon className="select-icon"><ChevronDown /></Base.Icon>
        </Base.Trigger>
        <Base.Portal>
          <Base.Positioner className="layer" sideOffset={6} collisionPadding={8} alignItemWithTrigger={false}>
            <Base.Popup className="glass pop menu select-menu">
              <Base.List>
                {options.map(([v, text]) => (
                  <Base.Item key={v} value={v} className="menu-item">
                    <Base.ItemText>{text}</Base.ItemText>
                    <Base.ItemIndicator className="end"><Check /></Base.ItemIndicator>
                  </Base.Item>
                ))}
              </Base.List>
            </Base.Popup>
          </Base.Positioner>
        </Base.Portal>
      </Base.Root>
    </div>
  );
}
