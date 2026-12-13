import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vitest/config'

export default defineConfig({
  resolve: {
    alias: [
      // The core library is built before it is published; tests read it from source.
      { find: '@dsh-ai-providers/core', replacement: fileURLToPath(new URL('../dsh-ai-core/src/index.ts', import.meta.url)) },
      // The client entry of these packages is a browser bundle; Node tests read its source instead.
      { find: /^(@deepseek-ai\/dsh-client-ui-(?:slots|primitives))\/client$/, replacement: '$1/src/client/index.ts' },
    ],
  },
})
