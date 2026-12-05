import type { Metadata } from 'next';
import './globals.css';
import GovBanner from '@/components/gov-banner';
import GovNav from '@/components/gov-nav';

export const metadata: Metadata = {
  title: 'Nebraska Equity Atlas',
  description: 'Race and ethnicity equity data for Nebraska geographies — a public data tool by PPRP Innovations',
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>
        <GovBanner />
        <GovNav />
        {children}
        <footer>
          <div className="container">
            <span>Nebraska Equity Atlas · PPRP Innovations · Data: ACS, BLS, FBI UCR, HUD, CDC</span>
            <span>neequityatlas.com</span>
          </div>
        </footer>
      </body>
    </html>
  );
}
