import type { APIRoute } from 'astro';
import {
  authenticateUser,
  createSession,
  checkLoginRateLimit,
  recordLoginFailure,
  clearLoginRateLimit,
} from '../../../lib/auth';

export const POST: APIRoute = async ({ request, cookies }) => {
  try {
    let identifier = '';
    let password = '';

    const contentType = request.headers.get('content-type') || '';
    if (contentType.includes('application/json')) {
      const body = await request.json();
      identifier = body.identifier || '';
      password = body.password || '';
    } else {
      const formData = await request.formData();
      identifier = formData.get('identifier')?.toString() || '';
      password = formData.get('password')?.toString() || '';
    }

    if (!identifier || !password) {
      if (!contentType.includes('application/json')) {
        return new Response(null, {
          status: 302,
          headers: { Location: `/login?error=${encodeURIComponent('NIM/NIP/Email dan Kata Sandi wajib diisi.')}` }
        });
      }
      return new Response(JSON.stringify({ error: 'NIM/NIP/Email dan Kata Sandi wajib diisi.' }), {
        status: 400,
        headers: { 'Content-Type': 'application/json' },
      });
    }

    const rateLimit = await checkLoginRateLimit(request, identifier);
    if (!rateLimit.allowed) {
      const waitMins = Math.max(1, Math.ceil((rateLimit.retryAfterSeconds || 60) / 60));
      const msg = `Terlalu banyak percobaan masuk. Silakan coba lagi dalam ${waitMins} menit.`;
      if (!contentType.includes('application/json')) {
        return new Response(null, {
          status: 302,
          headers: { Location: `/login?error=${encodeURIComponent(msg)}` },
        });
      }
      return new Response(JSON.stringify({ error: msg }), {
        status: 429,
        headers: {
          'Content-Type': 'application/json',
          'Retry-After': String(rateLimit.retryAfterSeconds || 60),
        },
      });
    }

    const authResult = await authenticateUser(identifier, password);
    if (authResult.error || !authResult.user) {
      await recordLoginFailure(request, identifier);
      if (!contentType.includes('application/json')) {
        return new Response(null, {
          status: 302,
          headers: { Location: `/login?error=${encodeURIComponent(authResult.error || 'Autentikasi gagal.')}` }
        });
      }
      return new Response(JSON.stringify({ error: authResult.error || 'Autentikasi gagal.' }), {
        status: 401,
        headers: { 'Content-Type': 'application/json' },
      });
    }

    await clearLoginRateLimit(request, identifier);
    await createSession(cookies, authResult.user, request);

    const redirectUrl = authResult.user.role === 'admin' ? '/admin/dashboard' : '/katalog';

    // If form submit without AJAX, redirect directly
    if (!contentType.includes('application/json')) {
      return new Response(null, {
        status: 302,
        headers: { Location: redirectUrl },
      });
    }

    return new Response(
      JSON.stringify({
        success: true,
        redirectUrl,
        user: {
          id: authResult.user.id,
          name: authResult.user.name,
          role: authResult.user.role,
        },
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } }
    );
  } catch (error) {
    console.error('[auth/login] Unexpected error:', error);
    return new Response(JSON.stringify({ error: 'Terjadi kesalahan server. Silakan coba beberapa saat lagi.' }), {
      status: 500,
      headers: { 'Content-Type': 'application/json' },
    });
  }
};

export const GET: APIRoute = async ({ redirect }) => {
  return redirect('/login', 302);
};
