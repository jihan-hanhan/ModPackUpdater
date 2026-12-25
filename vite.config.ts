import vue from '@vitejs/plugin-vue'
import { defineConfig } from 'vite'

// https://vite.dev/config/
export default defineConfig({
  plugins: [vue()],
  base: process.env.VITE_BASE_URL || "/",
  server: {
    port: 5173,
    // CurseForge API 需要代理来绕过浏览器端 CORS
    proxy: {
      '/curse-api': {
        target: 'https://api.curseforge.com',
        changeOrigin: true,
        rewrite: (path) => path.replace(/^\/curse-api/, ''),
        headers: {
          // 用户如果设置了 CURSEFORGE_API_KEY 环境变量会被注入
          ...(process.env.CURSEFORGE_API_KEY
            ? { 'x-api-key': process.env.CURSEFORGE_API_KEY }
            : {}),
        },
      },
    },
  },
})
