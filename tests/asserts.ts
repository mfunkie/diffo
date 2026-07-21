// Minimal assertions (no registry dependency needed for tests).

export function assert(cond: unknown, msg = "assertion failed"): asserts cond {
  if (!cond) throw new Error(msg);
}

export function assertEquals(actual: unknown, expected: unknown, msg?: string) {
  const a = JSON.stringify(actual);
  const e = JSON.stringify(expected);
  if (a !== e) throw new Error(msg ?? `assertEquals failed:\n  actual:   ${a}\n  expected: ${e}`);
}

export function assertStringIncludes(actual: string, expected: string, msg?: string) {
  if (!actual.includes(expected)) {
    throw new Error(msg ?? `assertStringIncludes failed: ${JSON.stringify(expected)} not in ${JSON.stringify(actual.slice(0, 400))}`);
  }
}

export function assertThrows(fn: () => unknown, msg?: string) {
  try {
    fn();
  } catch {
    return;
  }
  throw new Error(msg ?? "assertThrows: function did not throw");
}
