import { Popover } from '@base-ui/react/popover';
import { CloudSun, Cloudy, Lightbulb, LightbulbOff, Moon, SlidersHorizontal, Sun } from 'lucide-react';
import { useMemo, useRef, type KeyboardEvent, type PointerEvent } from 'react';
import { solarPosition } from '../scene/sun';
import { useStore, type Weather } from '../store';
import { clock } from './format';
import { PHONE, useMedia } from './media';
import { Slider } from './Slider';
import { Tip } from './Tip';

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const LENGTHS = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
const WEATHER = [['clear', 'Clear sky', Sun], ['hazy', 'Hazy sky', CloudSun], ['overcast', 'Overcast sky', Cloudy]] as const satisfies readonly (readonly [Weather, string, unknown])[];
const STEPS = 288; // five minutes
const LAST = 24 - 1 / 60;
const HORIZON = -0.833; // allows for refraction and the sun's radius

/** Sky colour by sun altitude in degrees. */
const SKY: [number, [number, number, number]][] = [
  [-18, [17, 21, 40]],
  [-10, [30, 38, 72]],
  [-5, [78, 72, 122]],
  [-1.5, [190, 112, 122]],
  [1.5, [240, 150, 92]],
  [6, [244, 196, 132]],
  [12, [160, 196, 224]],
  [35, [112, 172, 224]],
  [70, [82, 150, 216]],
];

function skyColor(altitude: number) {
  let i = 1;
  while (i < SKY.length - 1 && altitude > SKY[i]![0]) i++;
  const [a, from] = SKY[i - 1]!;
  const [b, to] = SKY[i]!;
  const t = Math.min(1, Math.max(0, (altitude - a) / (b - a)));
  return `rgb(${from.map((c, k) => Math.round(c + (to[k]! - c) * t)).join(' ')})`;
}

export function monthOfDay(day: number) {
  let month = 0;
  while (month < 11 && day > LENGTHS[month]!) day -= LENGTHS[month++]!;
  return { month, date: day };
}
const dayOfMonth = (month: number, date: number) =>
  LENGTHS.slice(0, month).reduce((a, b) => a + b, 0) + Math.min(date, LENGTHS[month]!);

/** The day's sky as one gradient, plus sunrise and sunset. */
function skyDay(day: number, latitude: number, longitude: number, utcOffset: number) {
  const altitude = (hour: number) => (solarPosition(day, hour, latitude, longitude, utcOffset).altitude * 180) / Math.PI;
  const stops: string[] = [];
  const events: { label: string; hour: number }[] = [];
  let previous = altitude(0);
  stops.push(`${skyColor(previous)} 0%`);
  for (let i = 0; i < STEPS; i++) {
    const from = (i * 24) / STEPS;
    const to = ((i + 1) * 24) / STEPS;
    const next = altitude(to);
    if ((i + 1) % 4 === 0) stops.push(`${skyColor(next)} ${((i + 1) / STEPS) * 100}%`);
    if (previous < HORIZON !== next < HORIZON)
      events.push({ label: next > previous ? 'Sunrise' : 'Sunset', hour: from + ((HORIZON - previous) / (next - previous)) * (to - from) });
    previous = next;
  }
  return { gradient: `linear-gradient(90deg, ${stops.join(', ')})`, events, altitude };
}

const percent = (hour: number) => `${(hour / 24) * 100}%`;

export function DaylightBar() {
  const env = useStore((s) => s.env);
  const site = useStore((s) => s.apartment?.site);
  const setEnv = useStore((s) => s.setEnv);
  const track = useRef<HTMLDivElement>(null);
  const { latitude = 40.7, longitude = -74, utcOffset = -5 } = site ?? {};
  const sky = useMemo(() => skyDay(env.day, latitude, longitude, utcOffset), [env.day, latitude, longitude, utcOffset]);
  const { month, date } = monthOfDay(env.day);
  const night = sky.altitude(env.time) < HORIZON;
  const phone = useMedia(PHONE);

  const setTime = (time: number) => setEnv({ time: Math.min(LAST, Math.max(0, time)) });
  const scrub = (e: PointerEvent) => {
    const box = track.current!.getBoundingClientRect();
    setTime(Math.round(((e.clientX - box.left) / box.width) * STEPS) / (STEPS / 24));
  };
  const onKey = (e: KeyboardEvent) => {
    const step: Record<string, number> = { ArrowLeft: -0.25, ArrowDown: -0.25, ArrowRight: 0.25, ArrowUp: 0.25, PageDown: -1, PageUp: 1, Home: -24, End: 24 };
    const delta = step[e.key];
    if (delta === undefined) return;
    e.preventDefault();
    setTime(env.time + delta);
  };
  const exposure = `${env.exposure > 0 ? '+' : env.exposure < 0 ? '−' : ''}${Math.abs(env.exposure).toFixed(1)}`;

  const quick = (
    <>
      <div className="weather" role="group" aria-label="Weather">
        {WEATHER.map(([weather, label, Icon]) => (
          <Tip key={weather} label={label} side="top">
            <button className="ib" aria-label={label} aria-pressed={env.weather === weather} onClick={() => setEnv({ weather })}>
              <Icon />
              <span className="cap">{label.split(' ')[0]}</span>
            </button>
          </Tip>
        ))}
      </div>
      <span className="sep" />
      <Tip label={env.lampsOn ? 'Turn every lamp off' : 'Turn every lamp on'} side="top">
        <button className="ib" aria-label="Lamps" aria-pressed={env.lampsOn} onClick={() => setEnv({ lampsOn: !env.lampsOn })}>
          {env.lampsOn ? <Lightbulb /> : <LightbulbOff />}
          <span className="cap">Lamps</span>
        </button>
      </Tip>
    </>
  );

  return (
    <section className="daylight glass" aria-label="Daylight and lighting">
      <div className="time">
        <output className="now">{clock(env.time)}</output>
        <span className="date">{date} {MONTHS[month]!.slice(0, 3)}</span>
      </div>
      <div className="scrubber">
        <div
          ref={track}
          className="day-track"
          role="slider"
          tabIndex={0}
          aria-label="Time of day"
          aria-valuemin={0}
          aria-valuemax={24}
          aria-valuenow={env.time}
          aria-valuetext={clock(env.time)}
          onKeyDown={onKey}
          onPointerDown={(e) => {
            e.currentTarget.setPointerCapture(e.pointerId);
            e.currentTarget.focus({ focusVisible: false } as FocusOptions);
            scrub(e);
          }}
          onPointerMove={(e) => {
            if (e.currentTarget.hasPointerCapture(e.pointerId)) scrub(e);
          }}
        >
          <div className="sky" style={{ background: sky.gradient }} />
          <span className={night ? 'orb moon' : 'orb sun'} style={{ left: percent(env.time) }} aria-hidden="true">
            {night ? <Moon /> : <Sun />}
          </span>
        </div>
        <div className="ticks">
          {sky.events.map((event) => (
            <span key={event.label + event.hour} style={{ left: percent(event.hour) }}>
              <span className="sr-only">{event.label} </span>
              {clock(event.hour)}
            </span>
          ))}
        </div>
      </div>
      <div className="controls">
        {!phone && quick}
        <Popover.Root>
          <Tip label="Month and exposure" side="top">
            <Popover.Trigger className="ib" aria-label={phone ? 'Sky, lamps, month and exposure' : 'Month and exposure'}>
              <SlidersHorizontal />
            </Popover.Trigger>
          </Tip>
          <Popover.Portal>
            <Popover.Positioner className="layer" side="top" align="end" sideOffset={14} collisionPadding={8}>
              <Popover.Popup className="glass pop settings" aria-label="Month and exposure">
                {phone && <div className="quick">{quick}</div>}
                <h3>Month</h3>
                <div className="months" role="group" aria-label="Month">
                  {MONTHS.map((name, i) => (
                    <button key={name} aria-label={name} aria-pressed={i === month} onClick={() => setEnv({ day: dayOfMonth(i, date) })}>
                      {name.slice(0, 3)}
                    </button>
                  ))}
                </div>
                <h3>
                  Exposure <output>{exposure} EV</output>
                </h3>
                <Slider label="Exposure" min={-3} max={3} step={0.1} origin={0} value={env.exposure} valueText={`${exposure} EV`} onChange={(v) => setEnv({ exposure: v })} />
              </Popover.Popup>
            </Popover.Positioner>
          </Popover.Portal>
        </Popover.Root>
      </div>
    </section>
  );
}
