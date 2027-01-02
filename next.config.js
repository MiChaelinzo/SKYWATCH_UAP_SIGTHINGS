/** @type {import('next').NextConfig} */
// Content-Security-Policy is Report-Only for now: it documents the intended
// allow-list (PayPal SDK/checkout, Google Fonts, Leaflet + CARTO/ArcGIS map tiles,
// https images/media) without risking a broken checkout or map. Watch for
// violations, then promote it to an enforcing Content-Security-Policy.
const cspReportOnly = [
    "default-src 'self'",
    "script-src 'self' 'unsafe-inline' 'unsafe-eval' https://www.paypal.com https://www.paypalobjects.com https://unpkg.com",
    "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com https://unpkg.com",
    "font-src 'self' data: https://fonts.gstatic.com",
    "img-src 'self' data: blob: https:",
    "media-src 'self' data: blob: https:",
    "connect-src 'self' https://www.paypal.com https://www.paypalobjects.com https://server.arcgisonline.com https://*.basemaps.cartocdn.com",
    "frame-src 'self' https://www.paypal.com https://www.sandbox.paypal.com",
    "worker-src 'self' blob:",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self' https://www.paypal.com",
    "frame-ancestors 'self'",
].join('; ');

const securityHeaders = [
    { key: 'X-Content-Type-Options', value: 'nosniff' },
    { key: 'X-Frame-Options', value: 'SAMEORIGIN' },
    { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
    {
        key: 'Permissions-Policy',
        value: 'camera=(self), microphone=(self), geolocation=(self), payment=(self "https://www.paypal.com"), interest-cohort=()',
    },
    // allow-popups keeps the PayPal checkout popup working.
    { key: 'Cross-Origin-Opener-Policy', value: 'same-origin-allow-popups' },
    { key: 'Content-Security-Policy-Report-Only', value: cspReportOnly },
];

const noStore = [{ key: 'Cache-Control', value: 'no-store' }];

const nextConfig = {
    reactStrictMode: true,
    poweredByHeader: false,
    images: {
        remotePatterns: [
            {
                protocol: "https",
                hostname: "replicate.com",
            },
            {
                protocol: "https",
                hostname: "replicate.delivery",
            },
        ],
    },
    async headers() {
        return [
            { source: '/:path*', headers: securityHeaders },
            // Auth/payment and AI/write endpoints must never be cached.
            { source: '/api/pro/:path*', headers: noStore },
            { source: '/api/addData', headers: noStore },
            { source: '/api/chat', headers: noStore },
            { source: '/api/vision', headers: noStore },
            { source: '/api/aiImage', headers: noStore },
            { source: '/api/audio', headers: noStore },
            { source: '/api/predictions', headers: noStore },
            { source: '/api/predictions/:path*', headers: noStore },
        ];
    },
}

module.exports = nextConfig
