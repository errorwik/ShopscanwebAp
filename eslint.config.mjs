import js from '@eslint/js';

let tsConfigs = [];
try {
  const tseslint = (await import('typescript-eslint')).default;
  const reactHooks = (await import('eslint-plugin-react-hooks')).default;
  tsConfigs = [
    ...tseslint.configs.recommended,
    {
      files: ['web/src/**/*.{ts,tsx}'],
      plugins: {
        'react-hooks': reactHooks,
      },
      rules: {
        ...reactHooks.configs.recommended.rules,
      },
    },
    {
      rules: {
        '@typescript-eslint/no-unused-vars': [
          'error',
          { argsIgnorePattern: '^_', varsIgnorePattern: '^_' },
        ],
        '@typescript-eslint/no-explicit-any': 'warn',
      },
    },
  ];
} catch {
  // typescript-eslint currently guards against TypeScript 7.x; tsc --noEmit handles full TS checking
}

export default [
  {
    ignores: [
      'dist/**',
      'web/dev-dist/**',
      'node_modules/**',
      'data/**',
      'playwright-report/**',
      '**/*.ts',
      '**/*.tsx',
    ],
  },
  js.configs.recommended,
  {
    files: ['scripts/**/*.mjs'],
    languageOptions: {
      globals: {
        process: 'readonly',
        Buffer: 'readonly',
        console: 'readonly',
        URL: 'readonly',
      },
    },
  },
  ...tsConfigs,
];
