import { Slider as Base } from '@base-ui/react/slider';

interface Props {
  label: string;
  value: number;
  min: number;
  max: number;
  step: number;
  onChange(value: number): void;
  onCommit?(): void;
  valueText?: string;
  className?: string;
  /** Fill starts here instead of at the left edge (exposure starts at zero). */
  origin?: number;
}

export function Slider({ label, value, min, max, step, onChange, onCommit, valueText, className = '', origin }: Props) {
  const at = (v: number) => ((Math.min(max, Math.max(min, v)) - min) / (max - min)) * 100;
  const from = at(origin ?? min);
  const to = at(value);
  return (
    <Base.Root className={`slider ${className}`} value={value} min={min} max={max} step={step} thumbAlignment="edge" onValueChange={(v) => onChange(v)} onValueCommitted={onCommit}>
      <Base.Control className="slider-control">
        <Base.Track className="slider-track">
          <span className="slider-fill" style={{ left: `${Math.min(from, to)}%`, width: `${Math.abs(to - from)}%` }} />
          <Base.Thumb className="slider-thumb" getAriaLabel={() => label} getAriaValueText={valueText ? () => valueText : undefined} />
        </Base.Track>
      </Base.Control>
    </Base.Root>
  );
}
