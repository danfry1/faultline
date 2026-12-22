import type { RuleExpectation } from '../types';

export const expected: RuleExpectation[] = [
  { rule: 'uncovered-catch', line: 14, messageId: 'hiddenError' },
  { rule: 'uncovered-catch', line: 15, messageId: 'hiddenError' },
  { rule: 'uncovered-catch', line: 16, messageId: 'hiddenError' },
  { rule: 'uncovered-catch', line: 17, messageId: 'hiddenError' },
  { rule: 'uncovered-catch', line: 18, messageId: 'hiddenError' },
  { rule: 'uncovered-catch', line: 19, messageId: 'hiddenError' },
  { rule: 'uncovered-catch', line: 20, messageId: 'hiddenError' },
  { rule: 'uncovered-catch', line: 21, messageId: 'hiddenError' },
  { rule: 'uncovered-catch', line: 22, messageId: 'hiddenError' },
  { rule: 'uncovered-catch', line: 26, shouldNotReport: true, note: 'the list has them all' },
  { rule: 'uncovered-catch', line: 27, shouldNotReport: true },
  { rule: 'uncovered-catch', line: 28, shouldNotReport: true, note: 'the mapper gets them' },
  { rule: 'uncovered-catch', line: 29, shouldNotReport: true, note: 'not known' },
  { rule: 'uncovered-catch', line: 30, shouldNotReport: true, note: 'not known' },
  { rule: 'uncovered-catch', line: 31, shouldNotReport: true, note: 'it stays the same' },
  { rule: 'uncovered-catch', line: 32, shouldNotReport: true },
  { rule: 'uncovered-catch', line: 33, shouldNotReport: true },
  { rule: 'uncovered-catch', line: 37, shouldNotReport: true, note: 'nothing is thrown' },
  { rule: 'uncovered-catch', line: 40, shouldNotReport: true, note: 'the list has them all' },
  { rule: 'uncovered-catch', line: 44, messageId: 'hiddenError' },
];
