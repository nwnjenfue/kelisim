const csp = [
  "default-src 'self'",
  "img-src 'self' data:",
  "style-src 'self' 'unsafe-inline'",
  // 'unsafe-eval' нужен только горячей перезагрузке в режиме разработки.
  `script-src 'self' 'unsafe-inline'${process.env.NODE_ENV === 'production' ? '' : " 'unsafe-eval'"}`,
  // NCALayer и KAZTOKEN слушают на компьютере пользователя.
  "connect-src 'self' ws: wss://127.0.0.1:13579 https://127.0.0.1:24680",
  "frame-ancestors 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "object-src 'none'",
].join('; ');

/** @type {import('next').NextConfig} */
const config = {
  poweredByHeader: false,
  // pdfmake читает шрифты и модули с диска, поэтому не собирается в бандл.
  serverExternalPackages: ['pdfmake'],
  devIndicators: false,
  experimental: { serverActions: { bodySizeLimit: '11mb' } },
  async headers() {
    return [
      {
        source: '/:path*',
        headers: [
          { key: 'Content-Security-Policy', value: csp },
          { key: 'X-Content-Type-Options', value: 'nosniff' },
          { key: 'X-Frame-Options', value: 'DENY' },
          { key: 'Referrer-Policy', value: 'same-origin' },
          { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=()' },
        ],
      },
    ];
  },
  webpack(cfg) {
    // ncalayer-js-client подключает пакет ws только вне браузера.
    cfg.resolve.alias = { ...cfg.resolve.alias, ws: false };
    return cfg;
  },
};

export default config;
