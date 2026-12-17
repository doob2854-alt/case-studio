import type { Metadata } from 'next';
import './globals.css';

export const metadata: Metadata = {
  title: '판례 스튜디오',
  description: '실제 판례 기반 쇼츠 소재 탐색 및 대본 관리 앱',
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="ko">
      <head>
        <link
          rel="stylesheet"
          as="style"
          crossOrigin=""
          href="https://cdn.jsdelivr.net/gh/orioncactus/pretendard@v1.3.9/dist/web/static/pretendard.min.css"
        />
      </head>
      <body className="antialiased">{children}</body>
    </html>
  );
}
