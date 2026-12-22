import type { RuleExpectation } from '../types';

// Every other line is asserted clean: the runner fails on unexpected reports
export const expected: RuleExpectation[] = [
  { rule: 'throw-type-mismatch', line: 12, messageId: 'transitiveError', note: 'started earlier' },
  { rule: 'throw-type-mismatch', line: 16, messageId: 'transitiveError', note: 'a list made by map' },
  { rule: 'throw-type-mismatch', line: 20, messageId: 'transitiveError', note: 'an element started earlier' },
  { rule: 'throw-type-mismatch', line: 22, messageId: 'transitiveError', note: 'a spread list' },
  { rule: 'throw-type-mismatch', line: 23, messageId: 'transitiveError', note: 'a property' },
  { rule: 'uncovered-catch', line: 29, messageId: 'uncheckedCatch' },
  { rule: 'uncovered-catch', line: 35, messageId: 'uncheckedCatch', note: 'started before the try' },
  { rule: 'uncovered-catch', line: 38, messageId: 'uncheckedCatch', note: 'a list made by map' },
  { rule: 'uncovered-catch', line: 40, messageId: 'uncheckedCatch', note: 'a list made by map' },
];
