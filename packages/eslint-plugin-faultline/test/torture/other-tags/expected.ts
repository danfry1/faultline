import type { RuleExpectation } from '../types';

export const expected: RuleExpectation[] = [
  { rule: 'no-raw-throw', line: 10, messageId: 'noRawThrowUseFactory' },
  { rule: 'no-raw-throw', line: 19, messageId: 'noRawThrowUseFactory' },
  { rule: 'no-raw-throw', line: 23, messageId: 'noRawThrowUseFactory' },
  { rule: 'no-raw-throw', line: 28, messageId: 'noRawThrowUseFactory' },
  { rule: 'throw-type-mismatch', line: 28, messageId: 'undeclaredThrow' },
];
