import type { APIRoute } from 'astro';
import { db, schema } from '../../../db';
import { eq } from 'drizzle-orm';
import { getCurrentUser, hashPassword } from '../../../lib/auth';

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function jsonResponse(payload: Record<string, unknown>, status = 200) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

export const POST: APIRoute = async ({ request, cookies }) => {
  const currentUser = await getCurrentUser(cookies);
  if (!currentUser || currentUser.role !== 'admin') {
    return jsonResponse({ error: 'Akses hanya untuk petugas perpustakaan.' }, 403);
  }

  let body: Record<string, unknown> = {};
  try {
    body = await request.json();
  } catch {
    return jsonResponse({ error: 'Format request tidak valid.' }, 400);
  }

  const name = String(body.name || '').trim();
  const email = String(body.email || '').trim().toLowerCase();
  const nim_nip = String(body.nim_nip || '').trim();
  const role = body.role === 'admin' ? 'admin' : body.role === 'student' ? 'student' : '';
  const password = String(body.password || '');

  if (!name || !email || !nim_nip || !role || !password) {
    return jsonResponse({ error: 'Semua kolom wajib diisi.' }, 400);
  }

  if (!EMAIL_REGEX.test(email)) {
    return jsonResponse({ error: 'Format email tidak valid.', field: 'email' }, 400);
  }

  if (password.length < 6) {
    return jsonResponse({ error: 'Kata sandi minimal 6 karakter.', field: 'password' }, 400);
  }

  try {
    const existingEmail = await db
      .select({ id: schema.users.id })
      .from(schema.users)
      .where(eq(schema.users.email, email))
      .get();

    if (existingEmail) {
      return jsonResponse({ error: 'Email sudah terdaftar pada akun lain.', field: 'email' }, 409);
    }

    const existingNimNip = await db
      .select({ id: schema.users.id })
      .from(schema.users)
      .where(eq(schema.users.nim_nip, nim_nip))
      .get();

    if (existingNimNip) {
      return jsonResponse({ error: 'NIM/NIP sudah terdaftar pada akun lain.', field: 'nim_nip' }, 409);
    }

    const hashedPassword = await hashPassword(password);

    const [createdUser] = await db
      .insert(schema.users)
      .values({
        name,
        email,
        nim_nip,
        role,
        password: hashedPassword,
      })
      .returning({
        id: schema.users.id,
        name: schema.users.name,
        email: schema.users.email,
        nim_nip: schema.users.nim_nip,
        role: schema.users.role,
        createdAt: schema.users.createdAt,
      });

    if (role === 'student') {
      await db
        .insert(schema.notifications)
        .values({
          userId: createdUser.id,
          title: 'Akun Diaktifkan',
          message:
            'Akun peminjaman perpustakaan Anda telah dibuat oleh petugas. Silakan mulai meminjam buku.',
          type: 'success',
          isRead: false,
        })
        .run();
    }

    return jsonResponse(
      {
        success: true,
        message: 'Akun baru berhasil ditambahkan.',
        user: createdUser,
      },
      201
    );
  } catch (error) {
    console.error('[users/create] Unexpected error:', error);
    return jsonResponse({ error: 'Gagal menambahkan akun baru.' }, 500);
  }
};
