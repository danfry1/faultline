import type { RuleExpectation } from '../types';

// Every other line is asserted clean: the runner fails on unexpected reports
export const expected: RuleExpectation[] = [
  { rule: 'throw-type-mismatch', line: 12, messageId: 'transitiveError' },
  { rule: 'throw-type-mismatch', line: 16, messageId: 'transitiveError' },
  { rule: 'throw-type-mismatch', line: 19, messageId: 'mismatch' },
  { rule: 'throw-type-mismatch', line: 24, messageId: 'transitiveError', note: 'a list in a list' },
  { rule: 'throw-type-mismatch', line: 40, messageId: 'transitiveError', note: 'returned without await' },
  { rule: 'uncovered-catch', line: 52, messageId: 'uncheckedCatch' },
];
