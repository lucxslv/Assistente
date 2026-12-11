import { useRef, useSyncExternalStore } from "react";

/**
 * Store externo mínimo, sem dependências, lido com `useSyncExternalStore`.
 *
 * Cada componente assina só o pedaço do estado que usa (`useStore(selector)`),
 * então uma atualização de tokens no streaming não redesenha a barra lateral,
 * o cabeçalho ou o composer. O estado é imutável: `set` sempre gera um objeto novo.
 */
export interface Store<S> {
  get(): S;
  set(patch: Partial<S> | ((state: S) => Partial<S>)): void;
  subscribe(listener: () => void): () => void;
}

export function createStore<S extends object>(initial: S): Store<S> {
  let state = initial;
  const listeners = new Set<() => void>();
  return {
    get: () => state,
    set(patch) {
      const next = typeof patch === "function" ? patch(state) : patch;
      let changed = false;
      for (const key in next) {
        if (!Object.is((state as any)[key], (next as any)[key])) {
          changed = true;
          break;
        }
      }
      if (!changed) return;
      state = { ...state, ...next };
      listeners.forEach((l) => l());
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}

/** Igualdade rasa: mesmas chaves com valores `Object.is` (ou arrays com os mesmos itens). */
export function shallowEqual<T>(a: T, b: T): boolean {
  if (Object.is(a, b)) return true;
  if (typeof a !== "object" || typeof b !== "object" || a === null || b === null) return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  const ka = Object.keys(a as object);
  const kb = Object.keys(b as object);
  if (ka.length !== kb.length) return false;
  for (const k of ka) {
    if (!Object.prototype.hasOwnProperty.call(b, k) || !Object.is((a as any)[k], (b as any)[k])) return false;
  }
  return true;
}

/**
 * Lê uma fatia de um store. O seletor pode devolver objetos novos a cada chamada:
 * o resultado só muda (e o componente só redesenha) quando `isEqual` diz que mudou.
 */
export function useSelector<S, T>(
  subscribe: (listener: () => void) => () => void,
  getState: () => S,
  selector: (state: S) => T,
  isEqual: (a: T, b: T) => boolean = shallowEqual
): T {
  // O cache considera o seletor também: seletores que dependem de props
  // (ex.: o id da conversa) são reavaliados quando a prop muda.
  const cache = useRef<{ state: S; selector: (state: S) => T; value: T } | null>(null);
  const getSnapshot = () => {
    const state = getState();
    const prev = cache.current;
    if (prev && Object.is(prev.state, state) && prev.selector === selector) return prev.value;
    const value = selector(state);
    if (prev && isEqual(prev.value, value)) {
      cache.current = { state, selector, value: prev.value };
      return prev.value;
    }
    cache.current = { state, selector, value };
    return value;
  };
  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
}
