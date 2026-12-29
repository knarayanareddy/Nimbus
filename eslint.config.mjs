import nextVitals from 'eslint-config-next/core-web-vitals';

export default [
  ...nextVitals,
  {
    rules: {
      // Pre-existing data-loading effects / timestamps; tracked as a UI refactor follow-up.
      'react-hooks/set-state-in-effect': 'off',
      'react-hooks/purity': 'off',
      'react-hooks/immutability': 'off',
    },
  },
  {
    ignores: [
      '.next/**',
      'node_modules/**',
      'out/**',
      '.test-build/**',
      'merged-app/**',
      'programs/**',
      'target/**',
    ],
  },
];
