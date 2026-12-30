import './globals.css'
import Navbar from '@/components/Navbar'

export const metadata = {
  title: 'SKYWATCH // UAP SURVEILLANCE NETWORK',
  description: 'Cyberpunk UAP Sighting Surveillance & Intelligence Platform 🛸',
}

export default function RootLayout({ children }) {
  return (
    <html lang="en" suppressHydrationWarning={true}>
      <body style={{ fontFamily: 'Rajdhani, system-ui, Arial, sans-serif' }}>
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
