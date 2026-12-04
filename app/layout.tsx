import type { Metadata } from 'next';
import './globals.css';

export const metadata: Metadata = {
  title: 'Nebraska Equity Atlas',
  description: 'Race and ethnicity equity data for Nebraska geographies',
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
