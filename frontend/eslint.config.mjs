import parser from '@typescript-eslint/parser'
import hooks from 'eslint-plugin-react-hooks'

export default [{
  files: ['src/**/*.{ts,tsx}'],
  languageOptions: { parser },
  plugins: { 'react-hooks': hooks },
  rules: {
    'react-hooks/rules-of-hooks': 'error',
    'no-async-promise-executor': 'error',
    'no-cond-assign': 'error',
    'no-constant-binary-expression': 'error',
    'no-debugger': 'error',
    'no-dupe-else-if': 'error',
    'no-duplicate-case': 'error',
    'no-fallthrough': 'error',
    'no-self-assign': 'error',
    'no-unreachable': 'error',
    'no-unsafe-finally': 'error',
    'no-unused-expressions': 'error',
    'no-var': 'error',
    'prefer-const': 'error',
    'use-isnan': 'error',
  },
}, {
  files: ['src/assistant/domain/**/*.ts'],
  rules: {
    'no-restricted-imports': ['error', { patterns: [{
      regex: '^(?!\\./[a-zA-Z]|\\.\\./\\.\\./(?:types|utils)$|zod$)',
      message: 'Keep UI, network access and Apple Intelligence outside the assistant domain.',
    }] }],
    'no-restricted-globals': ['error', 'window', 'document', 'fetch', 'localStorage', 'sessionStorage', 'indexedDB'],
  },
}, {
  files: ['src/assistant/*.{ts,tsx}'],
  ignores: ['**/*.test.*', '**/profileReader.ts', '**/SalesAnswer.tsx'],
  rules: {
    'no-restricted-imports': ['error', { paths: [{
      name: '../services/api', message: 'Use profileReader for scoped, read-only assistant queries.',
    }] }],
  },
}]
