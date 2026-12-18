import { generateManifest } from '@/lib/manifest';

export const dynamic = 'force-dynamic';

export async function GET() {
  const manifest = await generateManifest({
    id: '/technician',
    name: 'الفني',
    short_name: 'الفني',
    description: 'بوابة الفني {name} - إدارة البلاغات الميدانية والمشتركين',
    start_url: '/technician/login',
    scope: '/technician',
    theme_color: '#f59e0b',
    background_color: '#0a0520',
    shortcuts: [
      { name: 'Dashboard', url: '/technician/dashboard' },
      { name: 'البلاغات', url: '/technician/tickets' },
    ],
  });

  return new Response(JSON.stringify(manifest), {
    headers: {
      'Content-Type': 'application/manifest+json',
      'Cache-Control': 'public, max-age=300, s-maxage=300',
    },
  });
}
