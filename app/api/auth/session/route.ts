import { NextResponse } from 'next/server';
import { withErrorHandling } from '../../_utils/errors';
import { authService } from '../../../../lib/auth/auth-service';
import { isPlaceholderEmail } from '../../../../lib/auth/identity-provider';
import { prisma } from '../../../../lib/db/prisma';

/** The account's email, or null when there is none to show or the database can't be read. */
async function findAccountEmail(userId: string): Promise<string | null> {
  if (!prisma) return null;
  try {
    const account = await prisma.user.findUnique({
      where: { id: userId },
      select: { email: true },
    });
    return account && !isPlaceholderEmail(account.email) ? account.email : null;
  } catch (error) {
    console.warn('Could not read the account email for the session:', error);
    return null;
  }
}

export const GET = withErrorHandling(async (_req: Request) => {
  const user = await authService.getCurrentUser();

  if (!user) {
    return NextResponse.json({ authenticated: false, user: null });
  }

  return NextResponse.json({
    authenticated: true,
    user: {
      id: user.id,
      username: user.username,
      role: user.role,
      email: await findAccountEmail(user.id),
    },
  });
});
