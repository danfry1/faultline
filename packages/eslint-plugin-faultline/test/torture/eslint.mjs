// Lints files with ESLint, in Node because the TypeScript API does not run in Bun:
// node eslint.mjs <plugin> <rules as JSON> <file>…
// LINT_ROOT is the folder that has the files, if it is not this one.
import { ESLint } from 'eslint';
import parser from '@typescript-eslint/parser';

const [plugin, rules, ...files] = process.argv.slice(2);
const eslint = new ESLint({
  cwd: process.env.LINT_ROOT ?? import.meta.dirname,
  overrideConfigFile: true,
  overrideConfig: {
    files: ['**/*.ts'],
    languageOptions: { parser },
    plugins: { faultline: (await import(plugin)).default },
    rules: JSON.parse(rules),
  },
});
console.log(JSON.stringify(await eslint.lintFiles(files)));
