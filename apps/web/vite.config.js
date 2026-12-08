import { defineConfig } from 'vite'
export default defineConfig({ resolve: { dedupe: ['react', 'react-dom'] }, server: { proxy: { '/api': process.env.ZANQELA_API_PROXY || 'http://127.0.0.1:4000' } }, build: { rollupOptions: { input: ['index.html', 'admin.html', 'auth.html', 'seller.html'] } } })
