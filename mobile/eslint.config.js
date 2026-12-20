// https://docs.expo.dev/guides/using-eslint/
const { defineConfig, globalIgnores } = require('eslint/config');
const expoConfig = require('eslint-config-expo/flat');

module.exports = defineConfig([
  globalIgnores(['dist/*', '.expo/*', 'ios/*', 'android/*']),
  expoConfig,
  {
    rules: {
      // Match the web app's style (AGENTS.md at the repo root).
      yoda: ['error', 'always', { onlyEquality: true }],
      'no-console': ['warn', { allow: ['info', 'warn', 'error', 'debug', 'trace'] }],
      'no-restricted-syntax': [
        'error',
        {
          // Its Android view manager doesn't apply the prop, so an overlay provider keeps taking
          // every touch (the 1.0.17 freeze, #152).
          selector:
            "JSXOpeningElement[name.name='SafeAreaProvider'] > JSXAttribute[name.name='pointerEvents']",
          message:
            "Android's SafeAreaProvider ignores pointerEvents. Wrap it in a <View pointerEvents=...> instead.",
        },
      ],
    },
  },
]);
