import eslintJs from '@eslint/js';
import importPlugin from 'eslint-plugin-import';
import prettierConfig from 'eslint-config-prettier';

export default [
  {
    ignores: ['node_modules/**', 'dist/**', 'public/**', 'ext_Wasp-master/**'],
  },
  {
    languageOptions: {
      ecmaVersion: 'latest',
      sourceType: 'module',
      globals: {
        window: 'readonly',
        document: 'readonly',
        console: 'readonly',
        fetch: 'readonly',
        requestAnimationFrame: 'readonly',
      },
    },
    plugins: {
      import: importPlugin,
    },
    rules: {
      ...eslintJs.configs.recommended.rules,
      ...importPlugin.configs.recommended.rules,
      'import/no-unresolved': 'off',
      'import/extensions': ['error', 'ignorePackages', { js: 'always', json: 'always' }],
      camelcase: [
        'error',
        { properties: 'never', ignoreDestructuring: true, allow: ['^_[a-z][A-Za-z0-9]*$'] },
      ],
      'no-restricted-syntax': [
        'error',
        {
          selector:
            "MemberExpression[object.type='ThisExpression'][computed=false][property.name=/[a-z0-9]_[a-z0-9]/]",
          message: 'Use camelCase runtime fields; serialized transport keys belong in records.',
        },
      ],
      'no-unused-vars': ['warn', { argsIgnorePattern: '^_' }],
    },
  },
  prettierConfig,
];
