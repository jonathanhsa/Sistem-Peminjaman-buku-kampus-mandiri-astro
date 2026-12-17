import { defineMiddleware } from 'astro:middleware';
import { getCurrentUser } from './lib/auth';

const ADMIN_PAGE_PREFIXES = ['/admin', '/test-barcode'];
const STUDENT_PAGE_PREFIXES = ['/dashboard', '/katalog', '/pinjam', '/riwayat', '/notifikasi'];

function matchesPrefix(pathname: string, prefixes: string[]): boolean {
  return prefixes.some((prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`));
}

function applySecurityHeaders(response: Response, requestUrl: URL): Response {
  const headers = new Headers(response.headers);

  headers.set('X-Content-Type-Options', 'nosniff');
  headers.set('X-Frame-Options', 'DENY');
  headers.set('Referrer-Policy', 'strict-origin-when-cross-origin');
  // Allow camera on same origin for QR/Barcode scanner
  headers.set('Permissions-Policy', 'camera=(self), microphone=(), geolocation=()');

  if (requestUrl.protocol === 'https:') {
    headers.set('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
  }

  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

export const onRequest = defineMiddleware(async (context, next) => {
  const { pathname } = context.url;

  // Guard protected pages before page frontmatter queries run
  if (!pathname.startsWith('/api/')) {
    if (matchesPrefix(pathname, ADMIN_PAGE_PREFIXES)) {
      const user = await getCurrentUser(context.cookies);
      if (!user) {
        return applySecurityHeaders(context.redirect('/login', 302), context.url);
      }
      if (user.role !== 'admin') {
        return applySecurityHeaders(context.redirect('/katalog', 302), context.url);
      }
    } else if (matchesPrefix(pathname, STUDENT_PAGE_PREFIXES)) {
      const user = await getCurrentUser(context.cookies);
      if (!user) {
        return applySecurityHeaders(context.redirect('/login', 302), context.url);
      }
    }
  }

  const response = await next();
  return applySecurityHeaders(response, context.url);
});
