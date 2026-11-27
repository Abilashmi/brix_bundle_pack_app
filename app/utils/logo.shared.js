// Limits for uploaded logos (stored as a data URL in the template settings).
export const LOGO_MAX_CHARS = 200_000;

export function isValidLogo(value) {
  return typeof value === 'string' && value.length > 0 && value.length <= LOGO_MAX_CHARS;
}
