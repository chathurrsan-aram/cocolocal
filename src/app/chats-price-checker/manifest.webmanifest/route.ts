// Lets Chat add the price checker to his phone's home screen and open it full screen, like an app.
export const dynamic = 'force-static';

export function GET() {
  return Response.json(
    {
      name: 'Coco Local price checker',
      short_name: 'Prices',
      start_url: '/chats-price-checker',
      scope: '/chats-price-checker',
      display: 'standalone',
      background_color: '#16183d',
      theme_color: '#16183d',
      icons: [
        { src: '/chats-price-checker/apple-icon.png', sizes: '180x180', type: 'image/png' },
        { src: '/price-checker-icon-512.png', sizes: '512x512', type: 'image/png' },
      ],
    },
    { headers: { 'Content-Type': 'application/manifest+json', 'X-Robots-Tag': 'noindex' } },
  );
}
