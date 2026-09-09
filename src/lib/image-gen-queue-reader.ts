/** Serializes history reads and discards an obsolete response before processing a newer refresh. */
export function createImageQueueReader<T>(
  read: () => Promise<T>,
  publish: (value: T) => void,
  fail: (error: unknown) => void,
) {
  let version = 0;
  let active = false;
  let flight: Promise<void> | null = null;
  return {
    activate() {
      active = true;
    },
    dispose() {
      active = false;
      version++;
    },
    refresh(supersede = true) {
      if (!active) return Promise.resolve();
      if (flight && !supersede) return flight;
      version++;
      if (flight) return flight;
      flight = (async () => {
        while (active) {
          const requested = version;
          try {
            const value = await read();
            if (active && requested === version) publish(value);
          } catch (error) {
            if (active && requested === version) fail(error);
          }
          if (requested === version) break;
        }
      })().finally(() => {
        flight = null;
      });
      return flight;
    },
  };
}
