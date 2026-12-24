import './globals.css';
import type { Metadata } from 'next';

export const metadata: Metadata = {
  title: 'SolPulse',
  description: 'AI-curated Solana ecosystem intelligence',
};

export const viewport = {
  width: 'device-width',
  initialScale: 1,
  themeColor: '#000000',
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="en" className="dark">
      <body className="bg-black text-white antialiased">{children}</body>
    </html>
  );
}