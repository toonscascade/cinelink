export function describeCommandError(code: string | undefined): string {
  switch (code) {
    case 'TV_OFFLINE':
      return 'The TV is offline. Make sure the CineLink TV app is open.';
    case 'TIMEOUT':
      return 'The TV did not respond in time.';
    case 'OFFLINE':
      return 'Not connected to the CineLink server. Reconnecting…';
    case 'DEVICE_NOT_FOUND':
      return 'This TV is no longer paired to your account.';
    case 'NOTHING_PLAYING':
      return 'Nothing is loaded on the TV yet.';
    case 'NOT_READY':
      return 'The TV is still loading the video. Try again in a moment.';
    default:
      return 'The TV could not complete that command.';
  }
}

export function authErrorMessage(error: unknown): string {
  const raw = error instanceof Error ? error.message : typeof error === 'string' ? error : '';
  if (/invalid login credentials/i.test(raw)) return 'Incorrect email or password.';
  if (/email not confirmed/i.test(raw)) return 'Please confirm your email address first. Check your inbox for the link.';
  if (/already registered|already exists|user already/i.test(raw)) return 'That email is already registered. Try signing in instead.';
  if (/password should be at least|password is too short/i.test(raw)) return 'Password must be at least 6 characters.';
  if (/unable to validate email|invalid email/i.test(raw)) return 'Enter a valid email address.';
  if (/rate limit|too many/i.test(raw)) return 'Too many attempts. Wait a moment and try again.';
  if (/network|fetch|failed to fetch/i.test(raw)) return 'Cannot reach the server. Check your internet connection.';
  if (/signups not allowed|signup is disabled/i.test(raw)) return 'New sign-ups are disabled on this server.';
  return raw || 'Something went wrong. Please try again.';
}
