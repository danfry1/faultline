import type { RuleExpectation } from '../types';

export const expected: RuleExpectation[] = [
  { rule: 'throw-type-mismatch', line: 11, messageId: 'undeclaredThrow', note: 'thrown variable typed as unknown cannot be verified — should warn' },
  // no-raw-throw fires because wrong is typed unknown (rule does not infer narrowing through variable assignment)
  { rule: 'no-raw-throw', line: 11, messageId: 'noRawThrowUseFactory', note: 'expected: rule flags throw of unknown-typed variable' },
  { rule: 'no-raw-throw', line: 15, messageId: 'notCalled' },
  { rule: 'no-raw-throw', line: 17, messageId: 'notCalled' },
  { rule: 'no-raw-throw', line: 35, messageId: 'noRawThrowUseFactory', note: 'a helper that makes a plain Error' },
  { rule: 'no-raw-throw', line: 36, messageId: 'noRawThrowUseFactory', note: 'one of the two is a plain Error' },
];
