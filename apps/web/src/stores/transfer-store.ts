import { create } from 'zustand';
import type { IncomingRequest, LocalTask } from '../types';

interface TransferState {
  tasks: Record<string, LocalTask>;
  incoming: IncomingRequest[];

  upsertTasks: (tasks: LocalTask[]) => void;
  patchTask: (key: string, patch: Partial<LocalTask>) => void;
  patchTasks: (keys: string[], patch: Partial<LocalTask>) => void;
  removeTasks: (keys: string[]) => void;
  addIncoming: (request: IncomingRequest) => void;
  removeIncoming: (batchId: string) => void;
  setIncomingBusy: (batchId: string, busy: boolean) => void;
  clearIncoming: () => void;
}

export const useTransferStore = create<TransferState>((set) => ({
  tasks: {},
  incoming: [],

  upsertTasks: (tasks) =>
    set((state) => {
      if (tasks.length === 0) return state;
      const next = { ...state.tasks };
      for (const task of tasks) next[task.key] = task;
      return { tasks: next };
    }),

  patchTask: (key, patch) =>
    set((state) => {
      const current = state.tasks[key];
      if (!current) return state;
      return { tasks: { ...state.tasks, [key]: { ...current, ...patch, updatedAt: Date.now() } } };
    }),

  patchTasks: (keys, patch) =>
    set((state) => {
      if (keys.length === 0) return state;
      const next = { ...state.tasks };
      const now = Date.now();
      let changed = false;
      for (const key of keys) {
        const current = next[key];
        if (!current) continue;
        next[key] = { ...current, ...patch, updatedAt: now };
        changed = true;
      }
      return changed ? { tasks: next } : state;
    }),

  removeTasks: (keys) =>
    set((state) => {
      if (keys.length === 0) return state;
      const next = { ...state.tasks };
      for (const key of keys) {
        const task = next[key];
        if (task?.blobUrl) {
          try {
            URL.revokeObjectURL(task.blobUrl);
          } catch {
            // ignore
          }
        }
        delete next[key];
      }
      return { tasks: next };
    }),

  addIncoming: (request) =>
    set((state) => ({
      incoming: state.incoming.some((entry) => entry.batchId === request.batchId)
        ? state.incoming
        : [...state.incoming, request],
    })),

  removeIncoming: (batchId) =>
    set((state) => ({ incoming: state.incoming.filter((entry) => entry.batchId !== batchId) })),

  setIncomingBusy: (batchId, busy) =>
    set((state) => ({
      incoming: state.incoming.map((entry) => (entry.batchId === batchId ? { ...entry, busy } : entry)),
    })),

  clearIncoming: () => set({ incoming: [] }),
}));

export function tasksForBatch(tasks: Record<string, LocalTask>, batchId: string): LocalTask[] {
  return Object.values(tasks).filter((task) => task.batchId === batchId);
}
