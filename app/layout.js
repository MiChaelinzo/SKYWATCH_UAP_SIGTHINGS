import './globals.css'
import Navbar from '@/components/Navbar'

const SITE_URL = 'https://skywatch-uap-sigthings.vercel.app'
const TITLE = 'SKYWATCH — UAP Sightings Database & Map'
const DESCRIPTION =
  'Explore 206,148 UAP sighting records across 5 datasets, including GEIPAN and Project Blue Book. Search sightings, ask Sentinel AI, and unlock the map, news and official releases with SKYWATCH Pro for $4.99/month.'

export const metadata = {
  metadataBase: new URL(SITE_URL),
  title: {
    default: TITLE,
    template: '%s | SKYWATCH',
  },
  description: DESCRIPTION,
  keywords: [
    'UAP sightings database',
    'UFO sightings map',
    'UAP reports',
    'Project Blue Book',
    'GEIPAN',
    'UFO database search',
    'official UAP releases',
    'SKYWATCH Pro',
  ],
  applicationName: 'SKYWATCH',
  authors: [{ name: 'CyberWorld' }],
  creator: 'CyberWorld',
  publisher: 'CyberWorld',
  alternates: {
    canonical: '/',
  },
  robots: {
    index: true,
    follow: true,
    googleBot: {
      index: true,
      follow: true,
      'max-image-preview': 'large',
      'max-snippet': -1,
    },
  },
  openGraph: {
    type: 'website',
    url: SITE_URL,
    siteName: 'SKYWATCH',
    title: TITLE,
    description: DESCRIPTION,
    images: [
      {
        url: '/hero1.jpg',
        alt: 'SKYWATCH UAP sightings database',
      },
    ],
  },
  twitter: {
    card: 'summary_large_image',
    title: TITLE,
    description: DESCRIPTION,
    images: ['/hero1.jpg'],
  },
}

const structuredData = {
  '@context': 'https://schema.org',
  '@graph': [
    {
      '@type': 'WebSite',
      name: 'SKYWATCH',
      url: SITE_URL,
      description: DESCRIPTION,
      publisher: { '@type': 'Organization', name: 'CyberWorld' },
    },
    {
      '@type': 'Dataset',
      name: 'SKYWATCH UAP sighting records',
      description:
        '206,148 records across 5 overlapping UAP sighting datasets, including GEIPAN and Project Blue Book. Records across datasets are not unique sightings.',
      url: SITE_URL,
      creator: { '@type': 'Organization', name: 'CyberWorld' },
      isAccessibleForFree: true,
    },
  ],
}

export default function RootLayout({ children }) {
  return (
    <html lang="en" suppressHydrationWarning={true}>
      <body style={{ fontFamily: 'Rajdhani, system-ui, Arial, sans-serif' }}>
        <script
          type="application/ld+json"
          dangerouslySetInnerHTML={{ __html: JSON.stringify(structuredData) }}
        />
        <Navbar />
        {children}
        <footer style={{ padding: '24px 16px', textAlign: 'center', fontSize: '12px', opacity: 0.7 }}>
          SKYWATCH data sources include GEIPAN (CNES, France), Project Blue Book (US Air Force / NARA),
          UPDB, HATCH, and UFOSINT records credited to{' '}
          <a href="https://ufosint.com" target="_blank" rel="noreferrer">UFOSINT (ufosint.com)</a>.
          Record counts are records across overlapping datasets, not unique sightings.
        </footer>
      </body>
    </html>
  )
}
