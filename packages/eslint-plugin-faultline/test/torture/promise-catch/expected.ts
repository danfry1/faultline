import type { RuleExpectation } from '../types';

export const expected: RuleExpectation[] = [
  { rule: 'uncovered-catch', line: 13, messageId: 'uncheckedCatch' },
  { rule: 'uncovered-catch', line: 14, messageId: 'uncheckedCatch' },
  { rule: 'uncovered-catch', line: 15, messageId: 'droppedError' },
  { rule: 'uncovered-catch', line: 16, messageId: 'uncheckedCatch' },
  { rule: 'uncovered-catch', line: 17, shouldNotReport: true },
  { rule: 'uncovered-catch', line: 18, shouldNotReport: true },
  { rule: 'uncovered-catch', line: 19, shouldNotReport: true, note: 'the function receives the error' },
  { rule: 'uncovered-catch', line: 20, shouldNotReport: true },
  { rule: 'uncovered-catch', line: 21, shouldNotReport: true, note: 'fetch declares no errors' },
  { rule: 'uncovered-catch', line: 24, shouldNotReport: true, note: 'the new error keeps the caught one' },
  { rule: 'uncovered-catch', line: 27, shouldNotReport: true, note: 'the new error keeps the caught one' },
  { rule: 'no-raw-throw', line: 27, messageId: 'noRawThrowUseFactory' },
  { rule: 'uncovered-catch', line: 30, messageId: 'uncheckedCatch' },
  { rule: 'no-raw-throw', line: 30, messageId: 'noRawThrowUseFactory' },
  { rule: 'uncovered-catch', line: 33, shouldNotReport: true, note: 'already caught in the try block' },
  { rule: 'throw-type-mismatch', line: 37, shouldNotReport: true },
];
