export default function robots() {
  return {
    rules: {
      userAgent: '*',
      allow: '/',
      disallow: ['/api/'],
    },
    sitemap: 'https://skywatch-uap-sigthings.vercel.app/sitemap.xml',
  }
}
