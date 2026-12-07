import { WEBSOCKET_PORT } from './packages/shared/websocket'

// https://nuxt.com/docs/api/configuration/nuxt-config
export default defineNuxtConfig({
  compatibilityDate: '2025-07-15',

  // Application code lives in src/, and every generated file under .out/.
  srcDir: 'src/app',
  buildDir: '.out/nuxt',
  nitro: {
    output: { dir: '.out/output' },
    // Nitro's dev key-value mount defaults to .data/kv at the root. Nothing here uses it.
    devStorage: { data: { driver: 'fs', base: './.out/data/kv' } },
    // In dev Nuxt serves the pages, so the master's HTTP routes are proxied to
    // keep every request same-origin and the device cookie attached.
    devProxy: Object.fromEntries(
      ['/api', '/macro-images', '/plugins'].map((prefix) => [
        prefix,
        // No changeOrigin: the master checks Origin against Host, so Host must stay the page's.
        { target: `http://localhost:${process.env.MASTER_HTTP_PORT || 4323}${prefix}` },
      ]),
    ),
  },

  devtools: { enabled: false },
  css: ['~/assets/css/theme.css'],

  app: {
    head: {
      link: [{ rel: 'icon', type: 'image/svg+xml', href: '/_nuxt/assets/icons/logo.svg' }],
      // Set the theme before first paint so there is no light-mode flash.
      script: [
        {
          innerHTML:
            "try{var t=localStorage.getItem('macrotouch-theme');if(t!=='light'&&t!=='dark')t=matchMedia('(prefers-color-scheme: dark)').matches?'dark':'light';document.documentElement.dataset.theme=t}catch(e){}",
        },
      ],
    },
  },

  vue: { compilerOptions: { isCustomElement: (tag) => tag.startsWith('mt-') } },

  postcss: {
    plugins: {
      'postcss-nested': {},
    },
  },

  components: [
    {
      path: '~/components',
      pathPrefix: false,
    },
  ],

  modules: ['@pinia/nuxt', '@nuxt/eslint', '@nuxt/icon'],

  // Disable SSR — Electron renders client-side only
  ssr: false,

  // Where the web apps find the master's websocket. An empty host means the host
  // that served the page. HTTP is always same-origin, so it needs no setting.
  runtimeConfig: {
    public: {
      masterHost: process.env.MASTER_HOST || '',
      websocketPort: Number(process.env.WS_PORT || WEBSOCKET_PORT),
    },
  },

  // Dev server for UI work only; the master server is a separate process.
  devServer: {
    host: '0.0.0.0',
    port: 4321,
  },

  icon: {
    customCollections: [
      {
        prefix: 'mt',
        dir: './src/app/assets/icons',
      },
    ],
  },
})
