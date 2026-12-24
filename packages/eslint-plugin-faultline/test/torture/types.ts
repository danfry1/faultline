export type RuleName = 'no-leaked-error' | 'no-raw-throw' | 'no-unused-result' | 'throw-type-mismatch' | 'uncovered-catch' | 'uncovered-switch';

export interface RuleExpectation {
  rule: RuleName;
  line: number;
  /** ESLint messageId expected. Mutually exclusive with shouldNotReport. */
  messageId?: string;
  /** When true, asserts that no report is generated at `line` for `rule`. */
  shouldNotReport?: boolean;
  /** Optional: human-readable note for triage. */
  note?: string;
}
