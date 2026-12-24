import 'server-only';

export function getConfiguredSecret(value: string | undefined): string | null {
  const secret = value?.trim();
  if (
    !secret ||
    /^(?:your(?:[_ -]|$)|placeholder|example(?:[_ -]|$)|change[_ -]?me)/i.test(secret)
  ) {
    return null;
  }
  return secret;
}
