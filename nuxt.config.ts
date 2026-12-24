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
  },

  devtools: { enabled: false },
  css: ['~/assets/css/theme.css'],

  app: {
    head: {
      title: 'MacroTouch',
      htmlAttrs: { lang: 'en' },
      link: [{ rel: 'icon', type: 'image/svg+xml', href: '/favicon.svg' }],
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

  // For UI work only, and behind the master server, which other devices connect to.
  devServer: {
    host: '127.0.0.1',
    port: 4323,
  },

  icon: {
    // The icons the app itself uses are found by the scan and bundled. The rest of the sets the icon picker offers
    // come from the master (src/app/plugins/icons.client.ts). Only an icon from another set, which a plugin may
    // name, is looked up at the public Iconify API.
    provider: 'iconify',
    clientBundle: { scan: true },
    customCollections: [
      {
        prefix: 'mt',
        dir: './src/app/assets/icons',
      },
    ],
  },
})
