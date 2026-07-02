import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

export default defineConfig({
  plugins: [react()],
  server: {
    // Listen on all interfaces so phones/other devices on the LAN can connect.
    host: true,
  },
  build: {
    rollupOptions: {
      output: {
        // Split stable vendor code into its own long-cached chunks so app edits don't
        // bust them and the SEO landings parse less app code up front.
        manualChunks: {
          react: ['react', 'react-dom', 'react-router-dom'],
          supabase: ['@supabase/supabase-js'],
        },
      },
    },
  },
})
