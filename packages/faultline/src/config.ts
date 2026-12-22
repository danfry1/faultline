export interface ErrorSystemConfig {
  readonly captureStack: boolean;
  readonly redactPaths: readonly string[];
}

const DEFAULT_CONFIG: Readonly<ErrorSystemConfig> = Object.freeze({
  captureStack: true,
  redactPaths: Object.freeze([]),
});

// Held on globalThis because an app can load both the ESM and the CJS build of
// this package. With module-level state, redaction configured through one copy
// would silently not apply to errors serialized by the other.
const CONFIG_KEY = Symbol.for('faultline.config');
const store = globalThis as { [CONFIG_KEY]?: Readonly<ErrorSystemConfig> };

/** Configure global error system settings. Merges provided values into current config. */
export function configureErrors(
  input: Partial<ErrorSystemConfig>,
): Readonly<ErrorSystemConfig> {
  const current = getErrorConfig();

  const next = Object.freeze({
    captureStack: input.captureStack ?? current.captureStack,
    redactPaths: Object.freeze([...(input.redactPaths ?? current.redactPaths)]),
  });

  store[CONFIG_KEY] = next;
  return next;
}

/** Returns the current frozen error system configuration. Same reference until config changes. */
export function getErrorConfig(): Readonly<ErrorSystemConfig> {
  return store[CONFIG_KEY] ?? DEFAULT_CONFIG;
}

/** Resets error system configuration to defaults. Useful for test isolation. */
export function resetErrorConfig(): void {
  store[CONFIG_KEY] = undefined;
}
