// The lint gate (ESLint flat config, ESM). No preset: each block is one rule
// group with its reason, so the rules change only when this file changes.
import { defineConfig } from "eslint/config";
import tseslint from "typescript-eslint";

const typed = {
  plugins: { "@typescript-eslint": tseslint.plugin },
  languageOptions: {
    parser: tseslint.parser,
    parserOptions: {
      // Finds the nearest tsconfig.json for each file: the type information
      // that the no-unsafe-* and promise rules need.
      projectService: true,
      tsconfigRootDir: import.meta.dirname,
    },
  },
};

export default defineConfig(
  { ignores: ["dist/**"] },

  // `any`, written or leaked in from an untyped dependency.
  {
    ...typed,
    files: ["src/**/*.ts", "test/**/*.ts"],
    rules: {
      "@typescript-eslint/no-explicit-any": "error",
      "@typescript-eslint/no-unsafe-assignment": "error",
      "@typescript-eslint/no-unsafe-call": "error",
      "@typescript-eslint/no-unsafe-member-access": "error",
      "@typescript-eslint/no-unsafe-return": "error",
      "@typescript-eslint/no-unsafe-argument": "error",
    },
  },

  // A promise used as a value type-checks and is always truthy; a promise that
  // nobody awaits loses its error.
  {
    ...typed,
    files: ["src/**/*.ts", "test/**/*.ts"],
    rules: {
      "@typescript-eslint/no-misused-promises": [
        "error",
        { checksConditionals: true, checksVoidReturn: false, checksSpreads: true },
      ],
      "@typescript-eslint/no-floating-promises": "error",
    },
  },

  // Tests build untyped wire data by hand: the `any` rules guard shipped code.
  {
    files: ["test/**/*.ts"],
    rules: {
      "@typescript-eslint/no-explicit-any": "off",
      "@typescript-eslint/no-unsafe-assignment": "off",
      "@typescript-eslint/no-unsafe-call": "off",
      "@typescript-eslint/no-unsafe-member-access": "off",
      "@typescript-eslint/no-unsafe-return": "off",
      "@typescript-eslint/no-unsafe-argument": "off",
    },
  },
);
