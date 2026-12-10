/**
 * Store mínima de toasts (sem dependências). Qualquer módulo pode disparar
 * `toast(...)`; o <Toaster /> montado no App se inscreve e renderiza.
 */
export type ToastVariant = 'default' | 'success' | 'error';

export interface ToastAction {
  label: string;
  onClick: () => void;
}

export interface ToastItem {
  id: number;
  message: string;
  variant: ToastVariant;
  action?: ToastAction;
  duration: number;
}

type Listener = (toasts: ToastItem[]) => void;

let toasts: ToastItem[] = [];
let nextId = 1;
const listeners = new Set<Listener>();
const timers = new Map<number, ReturnType<typeof setTimeout>>();

const emit = () => listeners.forEach((l) => l(toasts));

export function dismissToast(id: number) {
  const timer = timers.get(id);
  if (timer) clearTimeout(timer);
  timers.delete(id);
  toasts = toasts.filter((t) => t.id !== id);
  emit();
}

export function toast(
  message: string,
  opts: { variant?: ToastVariant; action?: ToastAction; duration?: number } = {}
): number {
  const id = nextId++;
  const item: ToastItem = {
    id,
    message,
    variant: opts.variant ?? 'default',
    action: opts.action,
    duration: opts.duration ?? (opts.action ? 5000 : 3000),
  };
  // Mantém no máximo 3 toasts visíveis para não cobrir o composer no mobile.
  toasts = [...toasts, item].slice(-3);
  timers.set(id, setTimeout(() => dismissToast(id), item.duration));
  emit();
  return id;
}

export function subscribeToasts(listener: Listener): () => void {
  listeners.add(listener);
  listener(toasts);
  return () => {
    listeners.delete(listener);
  };
}
