/** Foreground navigation supersedes requests; background polls never interrupt an active fetch. */
export function createMonitorRequestGate() {
  let generation = 0;
  let active = false;
  return {
    begin(poll = false): number | null {
      if (poll && active) return null;
      active = true;
      return ++generation;
    },
    current(request: number): boolean {
      return request === generation;
    },
    finish(request: number): boolean {
      if (request !== generation) return false;
      active = false;
      return true;
    },
    invalidate(): void {
      generation++;
      active = false;
    },
  };
}
