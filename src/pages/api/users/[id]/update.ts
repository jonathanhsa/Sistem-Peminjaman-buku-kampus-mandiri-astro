import type { APIRoute } from 'astro';
import { db, schema } from '../../../../db';
import { and, eq, ne } from 'drizzle-orm';
import { createSession, getCurrentUser, hashPassword } from '../../../../lib/auth';
import type { User } from '../../../../db/schema';

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function jsonResponse(payload: Record<string, unknown>, status = 200) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

export const POST: APIRoute = async ({ params, request, cookies }) => {
  const currentUser = await getCurrentUser(cookies);
  if (!currentUser || currentUser.role !== 'admin') {
    return jsonResponse({ error: 'Akses hanya untuk petugas perpustakaan.' }, 403);
  }

  const id = parseInt(params.id || '0', 10);
  if (!Number.isInteger(id) || id <= 0) {
    return jsonResponse({ error: 'ID akun tidak valid.' }, 400);
  }

  let body: Record<string, unknown> = {};
  try {
    body = await request.json();
  } catch {
    return jsonResponse({ error: 'Format request tidak valid.' }, 400);
  }

  try {
    const existingUser = await db
      .select({
        id: schema.users.id,
        name: schema.users.name,
        email: schema.users.email,
        nim_nip: schema.users.nim_nip,
        role: schema.users.role,
        createdAt: schema.users.createdAt,
      })
      .from(schema.users)
      .where(eq(schema.users.id, id))
      .get();

    if (!existingUser) {
      return jsonResponse({ error: 'Akun tidak ditemukan.' }, 404);
    }

    const name = String(body.name || '').trim();
    const email = String(body.email || '').trim().toLowerCase();
    const nim_nip = String(body.nim_nip || '').trim();
    const role = body.role === 'admin' ? 'admin' : body.role === 'student' ? 'student' : '';
    const password = String(body.password || '');

    if (!name || !email || !nim_nip || !role) {
      return jsonResponse({ error: 'Nama, NIM/NIP, email, dan peran wajib diisi.' }, 400);
    }

    if (!EMAIL_REGEX.test(email)) {
      return jsonResponse({ error: 'Format email tidak valid.', field: 'email' }, 400);
    }

    if (password.length > 0 && password.length < 6) {
      return jsonResponse({ error: 'Kata sandi baru minimal 6 karakter.', field: 'password' }, 400);
    }

    if (id === currentUser.id && role !== 'admin') {
      return jsonResponse({ error: 'Anda tidak dapat menurunkan peran akun sendiri dari Admin.' }, 400);
    }

    if (existingUser.role === 'admin' && role === 'student') {
      const admins = await db
        .select({ id: schema.users.id })
        .from(schema.users)
        .where(eq(schema.users.role, 'admin'))
        .all();

      if (admins.length <= 1) {
        return jsonResponse({ error: 'Tidak dapat mengubah peran admin terakhir di sistem.' }, 400);
      }
    }

    const duplicateEmail = await db
      .select({ id: schema.users.id })
      .from(schema.users)
      .where(and(eq(schema.users.email, email), ne(schema.users.id, id)))
      .get();

    if (duplicateEmail) {
      return jsonResponse({ error: 'Email sudah digunakan oleh akun lain.', field: 'email' }, 409);
    }

    const duplicateNimNip = await db
      .select({ id: schema.users.id })
      .from(schema.users)
      .where(and(eq(schema.users.nim_nip, nim_nip), ne(schema.users.id, id)))
      .get();

    if (duplicateNimNip) {
      return jsonResponse({ error: 'NIM/NIP sudah digunakan oleh akun lain.', field: 'nim_nip' }, 409);
    }

    const updatePayload: {
      name: string;
      email: string;
      nim_nip: string;
      role: 'student' | 'admin';
      password?: string;
    } = {
      name,
      email,
      nim_nip,
      role,
    };

    if (password.length > 0) {
      updatePayload.password = await hashPassword(password);
    }

    const [updatedSafeUser] = await db
      .update(schema.users)
      .set(updatePayload)
      .where(eq(schema.users.id, id))
      .returning({
        id: schema.users.id,
        name: schema.users.name,
        email: schema.users.email,
        nim_nip: schema.users.nim_nip,
        role: schema.users.role,
        createdAt: schema.users.createdAt,
      });

    if (id === currentUser.id) {
      await createSession(
        cookies,
        {
          ...updatedSafeUser,
          password: '',
        } as User,
        request
      );
    }

    return jsonResponse(
      {
        success: true,
        message: 'Perubahan akun berhasil disimpan.',
        user: updatedSafeUser,
      },
      200
    );
  } catch (error) {
    console.error('[users/update] Unexpected error:', error);
    return jsonResponse({ error: 'Gagal memperbarui data akun.' }, 500);
  }
};
