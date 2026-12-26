import { create } from 'zustand';

/** Dialog kecil lintas halaman (login & gabung data tamu). */
interface UiStore {
  authModalOpen: boolean;
  openAuthModal: () => void;
  closeAuthModal: () => void;
}

export const useUiStore = create<UiStore>()((set) => ({
  authModalOpen: false,
  openAuthModal: () => set({ authModalOpen: true }),
  closeAuthModal: () => set({ authModalOpen: false }),
}));
