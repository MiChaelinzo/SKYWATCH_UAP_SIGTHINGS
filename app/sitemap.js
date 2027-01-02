const SITE_URL = 'https://skywatch-uap-sigthings.vercel.app'

export default function sitemap() {
  const routes = [
    '',
    '/AllSighting',
    '/Chat',
    '/Map',
    '/News',
    '/OfficialReleases',
    '/AddSighting',
    '/Pro',
  ]

  return routes.map((route) => ({
    url: `${SITE_URL}${route}`,
    changeFrequency: route === '' ? 'weekly' : 'monthly',
    priority: route === '' ? 1 : 0.8,
  }))
}
