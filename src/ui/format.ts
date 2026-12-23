export const cm = (metres: number) => Math.round(metres * 100);

export const sizeLabel = ([w, h, d]: [number, number, number]) => `${cm(w)} × ${cm(d)} × ${cm(h)} cm`;

export const clock = (hours: number) => {
  const minutes = Math.round(hours * 60) % 1440;
  return `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;
};

/** Parses what someone typed into a number field; null if it isn't a number. */
export const parseNumber = (text: string) => {
  const value = Number(text.trim().replace(',', '.'));
  return text.trim() && Number.isFinite(value) ? value : null;
};

export const degrees = (radians: number) => (((Math.round((radians * 180) / Math.PI) % 360) + 360) % 360);
