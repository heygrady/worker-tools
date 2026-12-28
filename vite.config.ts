import { defineConfig } from "vite-plus";

const slow = process.env.SLOW_TESTS === "1";

const ignored = [
  "**/node_modules/**",
  "**/.yarn/**",
  "**/.venv/**",
  "**/dist/**",
  "**/.astro/**",
  ".local/**",
  ".archive/**",
  // Skill links into vibes-repo (adopting.md): another repo's files, never formatted from here.
  ".agents/**",
  ".claude/**",
];

export default defineConfig({
  fmt: {
    // Devnotes prose is written by hand. Data JSON is written by code (JSON.stringify,
    // json.dump, the baselines), so formatting it would churn every regeneration: only the
    // manifests are formatted.
    ignorePatterns: [
      ...ignored,
      ".devnotes/**",
      "**/*.json",
      "!**/package.json",
      "!**/tsconfig*.json",
      "!**/deno.json",
    ],
    printWidth: 100,
    semi: true,
    singleQuote: false,
    sortPackageJson: true,
  },
  lint: {
    ignorePatterns: ignored,
    plugins: ["typescript", "unicorn", "oxc", "import"],
    options: {
      typeAware: true,
      typeCheck: true,
    },
    overrides: [
      {
        files: ["**/*.test.ts"],
        plugins: ["vitest"],
      },
    ],
  },
  // Fast tier by default; SLOW_TESTS=1 runs only the slow tier (test-tiers skill).
  test: slow
    ? {
        include: ["{apps,packages,tools}/*/tests/**/*.slow.test.ts"],
        setupFiles: ["@heygrady/test-live-data-vitest/setup"],
        tags: [{ name: "live_data" }],
      }
    : {
        include: ["{apps,packages,tools}/*/tests/**/*.test.ts"],
        exclude: ["**/node_modules/**", "**/*.slow.test.ts"],
        // Fast tests never read live data: pyproject's `live_data_roots`, shared with pytest.
        setupFiles: ["@heygrady/test-live-data-vitest/setup"],
        tags: [{ name: "live_data" }],
        // `--changed <ref>` (CI on a PR) runs only the tests the changed files reach; a change to
        // one of these runs them all. Globs match absolute paths, so each starts with **/. Not the
        // manifests (vitest's default): the ceremony's version step changes them on every PR that
        // versions, and a dependency change moves yarn.lock (vibes-repo ADR 0004).
        forceRerunTriggers: [
          "**/{vitest,vite}.config.*/**",
          "**/tsconfig*.json",
          "**/yarn.lock",
          "**/.yarnrc.yml",
          "**/.node-version",
        ],
      },
});
