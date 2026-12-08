import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    coverage: {
      exclude: ["src/**/.generated/**"],
      include: ["src/**/*.js"],
      provider: "istanbul",
      reporter: ["text-summary", "html"],
      reportsDirectory: "test/test-coverage",
      thresholds: {
        branches: 65,
        functions: 50,
        lines: 80,
        statements: 80,
      },
    },
    environment: "node",
    globals: true,
    include: ["test/**/*.test.js"],
    // Spectrum 2's built files import their CSS, which Node cannot load. Run through Vite,
    // a CSS import is empty, so a test can render the page's Spectrum parts unmocked.
    // The installer in Adobe's app library goes through Vite too, so a test can run it for
    // real against stand-ins for App Builder's storage (test/installation).
    server: {
      deps: {
        inline: [
          /@react-spectrum\/s2/,
          /aio-commerce-lib-app\/dist\/es\/(?:actions\/installation|common-|management-|repository-|utils-)/,
        ],
      },
    },
    silent: true,
    testTimeout: 30_000,
  },
});
