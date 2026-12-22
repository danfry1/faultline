// Lints files with ESLint, in Node because the TypeScript API does not run in Bun:
// node eslint.mjs <plugin> <rules as JSON> <file>…
import { ESLint } from 'eslint';
import parser from '@typescript-eslint/parser';

const [plugin, rules, ...files] = process.argv.slice(2);
const eslint = new ESLint({
  cwd: import.meta.dirname,
  overrideConfigFile: true,
  overrideConfig: {
    files: ['**/*.ts'],
    languageOptions: { parser },
    plugins: { faultline: (await import(plugin)).default },
    rules: JSON.parse(rules),
  },
});
console.log(JSON.stringify(await eslint.lintFiles(files)));
