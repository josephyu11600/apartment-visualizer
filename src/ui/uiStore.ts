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
  /** Catalogue filter; '' shows everything. */
  category: Category | '';
  set(patch: Partial<Omit<UiState, 'set'>>): void;
}

export const useUi = create<UiState>()((set) => ({
  report: null,
  notice: null,
  alert: null,
  importFile: null,
  drawer: null,
  pendingSample: null,
  category: '',
  set: (patch) => set(patch),
}));
