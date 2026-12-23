/** Retailer link parsing. Local string work only: nothing here touches the network. */
export interface ProductProvider {
  id: 'ikea' | 'other';
  matches(url: string): boolean;
  describe(url: string): { articleNumber?: string; name?: string };
}

function parse(url: string): URL | null {
  try {
    const u = new URL(/^https?:\/\//i.test(url.trim()) ? url.trim() : `https://${url.trim()}`);
    return /(^|\.)ikea\.(com|cn)$/i.test(u.hostname) ? u : null;
  } catch {
    return null;
  }
}

export const ikeaProvider: ProductProvider = {
  id: 'ikea',
  matches: (url) => parse(url) !== null && /\/p\/[^/]+/.test(parse(url)!.pathname),
  describe(url) {
    const slug = parse(url)?.pathname.match(/\/p\/([^/]+)/)?.[1];
    if (!slug) return {};
    const m = slug.match(/^(.*?)-?s?(\d{8})$/i);
    const words = (m ? m[1] : slug).split('-').filter(Boolean);
    const name = words.map((w) => w[0].toUpperCase() + w.slice(1)).join(' ');
    return { ...(m ? { articleNumber: m[2] } : {}), ...(name ? { name } : {}) };
  },
};

export const PROVIDERS: ProductProvider[] = [ikeaProvider];
export const providerFor = (url: string) => PROVIDERS.find((p) => p.matches(url));
