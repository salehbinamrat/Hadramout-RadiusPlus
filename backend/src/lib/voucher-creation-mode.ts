/**
 * Normalize voucher creation login mode across UI ('username-only') and backend ('username_only').
 * Preserves all 3 real login modes: 'username_only', 'same', and 'different'.
 */
export type NormalizedVoucherCreationMode = 'username_only' | 'same' | 'different';

export function normalizeVoucherCreationMode(
  value: unknown,
): NormalizedVoucherCreationMode | null {
  if (typeof value !== 'string') return null;
  const v = value.trim().toLowerCase();
  if (v === 'username_only' || v === 'username-only' || v === 'user_only' || v === 'no_password') {
    return 'username_only';
  }
  if (v === 'same') return 'same';
  if (v === 'different') return 'different';
  return null;
}
