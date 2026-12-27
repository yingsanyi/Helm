import { defineConfig, globalIgnores } from "eslint/config";
import obsidianmd from "eslint-plugin-obsidianmd";

export default defineConfig([
  globalIgnores([
    "node_modules/**",
    "dist/**",
    "main.js",
    "styles.css",
    "build/**",
    "tests/**",
    "tools/**",
    "vendor/**",
    "docs/**",
    "backup/**",
    "images/**",
    "outputs/**",
    ".tmp_*/**",
    "实际Vault路径/**",
    "NVIDIA Corporation/**",
    "爱迪升记账/**",
    ".tmp_inspect.py",
    "eslint.config.mjs"
  ]),
  ...obsidianmd.configs.recommended,
  {
    files: ["src/**/*.js"],
    languageOptions: {
      globals: {
        module: "writable",
        exports: "writable",
        __dirname: "readonly",
        __filename: "readonly"
      }
    }
  }
]);
