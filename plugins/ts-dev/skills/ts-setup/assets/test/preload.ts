/**
 * Runs once before any test file (bunfig.toml [test] preload) and shapes the
 * environment that every test, and every process a test starts, inherits.
 *
 * - Variables that reach off the machine or onto the desktop are removed, so a
 *   test run from a developer's shell sends no telemetry and opens no window.
 *   A test that needs one of them sets its own value.
 * - The machine's credential store refuses every call, so no test reads a real
 *   secret or raises an unlock dialog. A test of the store passes its own fake.
 */

const SCRUBBED_PREFIXES = ["OTEL_"];
const SCRUBBED_NAMES = ["DISPLAY", "WAYLAND_DISPLAY", "TMUX"];

for (const key of Object.keys(process.env)) {
  if (SCRUBBED_PREFIXES.some((prefix) => key.startsWith(prefix)) || SCRUBBED_NAMES.includes(key)) {
    delete process.env[key];
  }
}

const noCredentialStore = (): Promise<never> =>
  Promise.reject(new Error("the test suite has no credential store; pass a fake"));
(Bun as { secrets: unknown }).secrets = {
  get: noCredentialStore,
  set: noCredentialStore,
  delete: noCredentialStore,
};
