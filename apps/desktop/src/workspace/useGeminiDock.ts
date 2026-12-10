import { listen } from '@tauri-apps/api/event';
import { useEffect } from 'react';
import { coreCall, isTauriRuntime } from '../lib/core';
import { useUiStore } from '../store/ui';

export function useGeminiDock() {
  const ready = useUiStore((s) => s.coreStatus.state === 'ready');
  const docked = useUiStore((s) => s.geminiDocked);
  useEffect(() => {
    if (!isTauriRuntime()) return;
    const subscription = listen<boolean>('dock://state', ({ payload }) =>
      useUiStore.getState().setGeminiDocked(payload),
    );
    return () => {
      void subscription.then((remove) => remove()).catch(() => undefined);
    };
  }, []);
  useEffect(() => {
    if (!ready || !isTauriRuntime()) return;
    void coreCall('desktop.captureShortcut', {})
      .then(({ registered }) => {
        useUiStore.getState().setGlobalCapture(registered);
      })
      .catch(() => undefined);
  }, [ready]);
  useEffect(() => {
    if (!ready || !docked || !isTauriRuntime()) return;
    const timer = setInterval(() => {
      void coreCall('desktop.geminiStatus', {})
        .then(({ docked: current }) => {
          useUiStore.getState().setGeminiDocked(current);
        })
        .catch(() => undefined);
    }, 2500);
    return () => clearInterval(timer);
  }, [ready, docked]);
}
