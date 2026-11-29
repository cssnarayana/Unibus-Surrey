import WelcomeSplash from '@/components/WelcomeSplash';
import type { Metadata, Viewport } from 'next';
import type { ReactNode } from 'react';
import "leaflet/dist/leaflet.css";
import "./globals.css";

export const metadata: Metadata = {
  title: 'UniBus | Know where to go. Know when to leave.',
  description: 'Buses, journeys and fares across Surrey. Know where to go. Know when to leave.',
};

export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  themeColor: '#0D1110',
};

export default function RootLayout({ children }: Readonly<{ children: ReactNode }>) {
  return (
    <html lang="en">
      <body><WelcomeSplash />
        {children}</body>
    </html>
  );
}

