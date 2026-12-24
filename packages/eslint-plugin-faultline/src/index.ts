import { uncoveredCatch } from './rules/uncovered-catch';
import { noRawThrow } from './rules/no-raw-throw';
import { noLeakedError } from './rules/no-leaked-error';
import { noUnusedResult } from './rules/no-unused-result';
import { uncoveredSwitch } from './rules/uncovered-switch';
import { throwTypeMismatch } from './rules/throw-type-mismatch';
import { version } from '../package.json';

type RuleName = 'uncovered-catch' | 'uncovered-switch' | 'no-leaked-error' | 'no-raw-throw' | 'no-unused-result' | 'throw-type-mismatch';
type Severity = 'off' | 'warn' | 'error';

/** The parts of a rule that ESLint and Oxlint agree on, so that the types of neither are needed. */
interface Rule {
  readonly meta: {
    readonly type: 'problem' | 'suggestion';
    readonly docs: { readonly description: string; readonly url: string };
    readonly messages: Record<string, string>;
    readonly schema: object[];
    readonly hasSuggestions?: boolean;
  };
  create(context: object): Record<string, (node: unknown) => void>;
}

interface Preset {
  plugins: { faultline: { rules: Record<RuleName, Rule> } };
  rules: Record<`faultline/${RuleName}`, Severity | [Severity, { allowAppErrors: boolean } | { only: 'attempt' }]>;
}

interface Plugin {
  meta: { name: string; version: string };
  rules: Record<RuleName, Rule>;
  configs: Record<'recommended' | 'strict' | 'all', Preset>;
}

const rules = {
  'uncovered-catch': uncoveredCatch,
  'uncovered-switch': uncoveredSwitch,
  'no-raw-throw': noRawThrow,
  'no-leaked-error': noLeakedError,
  'no-unused-result': noUnusedResult,
  'throw-type-mismatch': throwTypeMismatch,
} as unknown as Record<RuleName, Rule>;

/**
 * Lint rules for faultline, for Oxlint and ESLint.
 *
 * Three presets for incremental adoption, which all report ignored Results, missed cases and errors sent as they are:
 *
 * - **recommended**: use typed error factories instead of `new Error()`, and keep their type in `attempt`.
 * - **strict**: also handle the errors in catch blocks, and declare the ones thrown.
 * - **all**: use Results everywhere, and never throw.
 *
 * ESLint takes a whole preset. Oxlint takes its `rules`.
 */
const plugin: Plugin = {
  meta: {
    name: 'eslint-plugin-faultline',
    version,
  },
  rules,
  configs: {
    /** Stage 1: Replace `new Error()` with typed error factories */
    recommended: {
      plugins: { faultline: { rules } },
      rules: {
        'faultline/no-raw-throw': ['warn', { allowAppErrors: true }],
        'faultline/no-leaked-error': 'error',
        'faultline/no-unused-result': 'error',
        'faultline/uncovered-switch': 'error',
        'faultline/uncovered-catch': ['warn', { only: 'attempt' }],
        'faultline/throw-type-mismatch': 'off',
      },
    },
    /** Stage 2: Handle errors in catch blocks, catch throw/type drift */
    strict: {
      plugins: { faultline: { rules } },
      rules: {
        'faultline/no-raw-throw': ['warn', { allowAppErrors: true }],
        'faultline/no-leaked-error': 'error',
        'faultline/no-unused-result': 'error',
        'faultline/uncovered-switch': 'error',
        'faultline/uncovered-catch': 'warn',
        'faultline/throw-type-mismatch': 'error',
      },
    },
    /** Stage 3: Use Result types everywhere — no throws, full typed handling */
    all: {
      plugins: { faultline: { rules } },
      rules: {
        'faultline/no-raw-throw': 'error',
        'faultline/no-leaked-error': 'error',
        'faultline/no-unused-result': 'error',
        'faultline/uncovered-switch': 'error',
        'faultline/uncovered-catch': 'error',
        'faultline/throw-type-mismatch': 'error',
      },
    },
  },
};

export default plugin;
