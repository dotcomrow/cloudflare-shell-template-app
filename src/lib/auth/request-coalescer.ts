export type KeyedRequestCoalescer<T> = {
  run(key: string, request: () => Promise<T>): Promise<T>;
  clear(): void;
};

/**
 * Shares one in-flight request among callers asking for the same resource.
 * Completed responses are deliberately not cached here; callers keep control
 * of response lifetime and invalidation.
 */
export function createKeyedRequestCoalescer<T>(): KeyedRequestCoalescer<T> {
  const inFlight = new Map<string, Promise<T>>();

  return {
    run(key, request) {
      const existing = inFlight.get(key);
      if (existing) {
        return existing;
      }

      const promise = Promise.resolve().then(request);
      inFlight.set(key, promise);
      const clear = () => {
        if (inFlight.get(key) === promise) {
          inFlight.delete(key);
        }
      };
      void promise.then(clear, clear);
      return promise;
    },
    clear() {
      inFlight.clear();
    },
  };
}
