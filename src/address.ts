/** Turns what someone types into an origin, or returns null when it is not a web address. */
export function parseOrigin(input: string): string | null {
  const text = input.trim();
  if (!text) return null;
  const match = /^(?:(https?):\/\/)?([a-z0-9.-]+|\[[0-9a-f:]+\])(?::(\d{1,5}))?(?:[/?#].*)?$/i.exec(text);
  if (!match) return null;
  const [, scheme = 'https', host, port] = match;
  const protocol = scheme.toLowerCase();
  const isDefaultPort = !port || Number(port) === (protocol === 'https' ? 443 : 80);
  return `${protocol}://${host.toLowerCase()}${isDefaultPort ? '' : `:${Number(port)}`}`;
}
