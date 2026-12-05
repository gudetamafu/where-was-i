import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

export default defineConfig({
	resolve: {
		// The plugin's `import ... from 'obsidian'` gets an in-memory stand-in for the Obsidian API.
		alias: { obsidian: fileURLToPath(new URL('./tests/fake/obsidian.ts', import.meta.url)) },
	},
	test: {
		environment: 'jsdom',
		setupFiles: ['./tests/fake/setup.ts'],
		include: ['tests/**/*.test.ts'],
	},
});
