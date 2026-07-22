// Transient status/error messages, replacing the old imperative #toast div.

// @ts-types="@types/react"
import { useCallback, useEffect, useRef, useState } from "react";

export interface ToastState {
  message: string;
  isError: boolean;
}

export function useToast() {
  const [toastState, setToastState] = useState<ToastState | null>(null);
  const timerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  const toast = useCallback((message: string, isError = false) => {
    setToastState({ message, isError });
    clearTimeout(timerRef.current);
    timerRef.current = setTimeout(
      () => setToastState(null),
      isError ? 8000 : 4000,
    );
  }, []);

  useEffect(() => () => clearTimeout(timerRef.current), []);

  return { toast, toastState };
}

export function Toast({ state }: { state: ToastState | null }) {
  if (!state) return null;
  return (
    <div id="toast" className={state.isError ? "error" : undefined}>
      {state.message}
    </div>
  );
}
