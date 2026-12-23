import AES from 'crypto-js/aes';

export class ApiError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
  }
}

export interface Account {
  username: string;
  role?: string;
  permissions?: string[];
}

async function call<T>(method: 'GET' | 'POST', path: string, body?: object): Promise<T> {
  let response: Response;
  try {
    response = await fetch(path, {
      method,
      headers: { Accept: 'application/json', ...(body && { 'Content-Type': 'application/json' }) },
      body: body && JSON.stringify(body),
      credentials: 'same-origin',
    });
  } catch {
    // Offline, or the proxy redirected to its sign-in page on another domain.
    throw new ApiError('No answer from the NanoKVM. Your proxy sign-in may have expired.', 0);
  }
  const text = await response.text();
  let json: any;
  try {
    json = JSON.parse(text);
  } catch {
    // Usually a proxy's own error page, so pass on what it says.
    const page = new DOMParser().parseFromString(text, 'text/html');
    page.querySelectorAll('script, style, noscript').forEach((element) => element.remove());
    const words = `${page.title} ${page.body?.textContent ?? ''}`.replace(/\s+/g, ' ').trim().slice(0, 200);
    throw new ApiError(`Something in front of the NanoKVM answered instead of it (HTTP ${response.status}).${words ? ` It said: “${words}”` : ''}`, 0);
  }
  if (response.status === 401) throw new ApiError('Not signed in.', 401);
  if (response.status === 403) throw new ApiError('Your NanoKVM account is not allowed to do that.', 403);
  if (!response.ok || json.code !== 0) throw new ApiError(json.msg || `Request failed (HTTP ${response.status}).`, response.status);
  return json.data as T;
}

// NanoKVM's own web app uses this fixed key, so it hides nothing. TLS protects the password.
const LOGIN_KEY = 'nanokvm-sipeed-2024';

export const api = {
  account: () => call<Account>('GET', '/api/auth/account'),
  login: (username: string, password: string) =>
    call('POST', '/api/auth/login', { username, password: encodeURIComponent(AES.encrypt(password, LOGIN_KEY).toString()) }),
  logout: () => call('POST', '/api/auth/logout'),
  leds: () => call<{ pwr: boolean; hdd: boolean }>('GET', '/api/vm/gpio'),
  press: (type: 'power' | 'reset', duration: number) => call('POST', '/api/vm/gpio', { type, duration }),
  screen: (type: 'type' | 'fps' | 'quality', value: number) => call('POST', '/api/vm/screen', { type, value }),
  resetHid: () => call('POST', '/api/hid/reset'),
};
