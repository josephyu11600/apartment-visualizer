/** State that only the panels care about. */
import { create } from 'zustand';
import type { Category } from '../catalog/types';

export interface Report {
  title: string;
  intro: string;
  errors: string[];
  warnings: string[];
}

interface UiState {
  report: Report | null;
  /** Short status line that goes away by itself. */
  notice: string | null;
  /** A problem that stays until dismissed. */
  alert: string | null;
  /** Model file waiting in the import dialog. */
  importFile: File | null;
  drawer: 'catalogue' | 'more' | null;
  /** Sample waiting for the go-ahead to replace an edited layout. */
  pendingSample: { name: string; file: string } | null;
  layoutsOpen: boolean;
  /** The saved layout being worked on, if any. */
  layoutId: string | null;
  /** Catalogue filter; '' shows everything. */
  category: Category | '';
  set(patch: Partial<Omit<UiState, 'set'>>): void;
}

const LAYOUT_KEY = 'apartment-visualizer:layout';
function rememberedLayout() { try { return localStorage.getItem(LAYOUT_KEY); } catch { return null; } }

export const useUi = create<UiState>()((set) => ({
  report: null,
  notice: null,
  alert: null,
  importFile: null,
  drawer: null,
  pendingSample: null,
  layoutsOpen: false,
  layoutId: rememberedLayout(),
  category: '',
  set: (patch) => set(patch),
}));

// The last session is restored on the next visit, so remember which layout it came from.
useUi.subscribe((s, p) => {
  if (s.layoutId === p.layoutId) return;
  try { if (s.layoutId) localStorage.setItem(LAYOUT_KEY, s.layoutId); else localStorage.removeItem(LAYOUT_KEY); } catch { /* Private browsing: it just isn't remembered. */ }
});
