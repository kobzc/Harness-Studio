import { create } from 'zustand';

/** Why quota cannot be read right now; `null` = no known fault. */
export type QuotaFault = 'scheduler_unavailable' | 'failed';

interface QuotaFaultState {
  fault: QuotaFault | null;
  set: (fault: QuotaFault) => void;
  clear: () => void;
}

/** Shared by every orb so one failed refresh shows as an explicit error state everywhere. */
export const useQuotaFaultStore = create<QuotaFaultState>((set) => ({
  fault: null,
  set: (fault) => set({ fault }),
  clear: () => set({ fault: null }),
}));
