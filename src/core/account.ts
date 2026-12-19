export interface AccountMedal {
  id: string;
  name: string;
  description?: string;
  color?: string;
  glyph?: string;
}

export interface AccountUser {
  id: string;
  username: string;
  displayName: string;
  email?: string;
  avatar?: string | null;
  role: string;
  createdAt?: number;
  lastLoginAt?: number | null;
  medals?: AccountMedal[];
}

export type AccountStatus = 'anonymous' | 'checking' | 'authenticated' | 'error';

export interface AccountState {
  status: AccountStatus;
  token: string;
  user: AccountUser | null;
  error: string;
}

export interface DeviceLoginInfo {
  deviceCode: string;
  userCode: string;
  verificationUri: string;
  expiresIn: number;
  interval: number;
}

export interface DevicePollResult {
  status: 'pending' | 'approved' | 'denied' | 'expired' | 'error';
  message?: string;
}

const STORE_KEY = 'vaimod_account_v1';
const PROD_API = 'https://vaimod.pages.dev/PM/api';

function apiBase(): string {
  try {
    if (/^(localhost|127\.0\.0\.1|\[::1\])$/.test(location.hostname)) {
      const override = localStorage.getItem('vaimod_api_base');
      if (override && /^https?:\/\//.test(override)) return override.replace(/\/+$/, '');
    }
  } catch {
    /* ignore */
  }
  return PROD_API;
}

function readStored(): { token: string; user: AccountUser | null } {
  try {
    const raw = localStorage.getItem(STORE_KEY);
    if (!raw) return { token: '', user: null };
    const obj = JSON.parse(raw) as { token?: unknown; user?: unknown };
    if (typeof obj.token !== 'string' || obj.token.length < 20) return { token: '', user: null };
    const u = obj.user && typeof obj.user === 'object' ? (obj.user as AccountUser) : null;
    return { token: obj.token, user: u && typeof u.id === 'string' ? u : null };
  } catch {
    return { token: '', user: null };
  }
}

function persist(token: string, user: AccountUser | null): void {
  try {
    if (!token) {
      localStorage.removeItem(STORE_KEY);
      return;
    }
    localStorage.setItem(STORE_KEY, JSON.stringify({ token, user, savedAt: Date.now() }));
  } catch {
    /* ignore */
  }
}

const stored = readStored();
let state: AccountState = stored.token
  ? { status: 'checking', token: stored.token, user: stored.user, error: '' }
  : { status: 'anonymous', token: '', user: null, error: '' };

const listeners = new Set<() => void>();

function emit(): void {
  state = { ...state };
  for (const fn of listeners) {
    try {
      fn();
    } catch {
      /* ignore */
    }
  }
}

function setState(patch: Partial<AccountState>): void {
  state = { ...state, ...patch };
  emit();
}

export function getAccountState(): AccountState {
  return state;
}

export function subscribeAccount(fn: () => void): () => void {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
}

function clientHeaders(withAuth = true): Record<string, string> {
  const h: Record<string, string> = {
    'Content-Type': 'application/json',
    'X-PM-Client': 'userscript',
  };
  if (withAuth && state.token) h['Authorization'] = `Bearer ${state.token}`;
  return h;
}

async function readJson(res: Response): Promise<Record<string, unknown> | null> {
  try {
    return (await res.json()) as Record<string, unknown>;
  } catch {
    return null;
  }
}

/** 向服务端确认本地令牌仍然有效；401 时清除本地登录态 */
export async function verifyAccount(): Promise<void> {
  if (!state.token) {
    if (state.status !== 'anonymous') setState({ status: 'anonymous', user: null, error: '' });
    return;
  }
  setState({ status: 'checking', error: '' });
  const token = state.token;
  let res: Response;
  try {
    res = await fetch(`${apiBase()}/auth/me`, {
      method: 'GET',
      credentials: 'omit',
      cache: 'no-store',
      headers: clientHeaders(true),
    });
  } catch {
    if (state.token === token) setState({ status: 'error', error: '无法连接账号服务器，请检查网络后重试' });
    return;
  }
  const data = await readJson(res);
  if (state.token !== token) return;
  if (res.ok && data && data.ok !== false) {
    const user = (data.user as AccountUser | null) || state.user;
    if (user) {
      persist(token, user);
      setState({ status: 'authenticated', user, error: '' });
      return;
    }
    persist('', null);
    setState({ status: 'anonymous', token: '', user: null, error: '' });
    return;
  }
  if (res.status === 401 || res.status === 403) {
    persist('', null);
    setState({ status: 'anonymous', token: '', user: null, error: '' });
    return;
  }
  setState({
    status: 'error',
    error: (data && typeof data.error === 'string' && data.error) || `账号服务异常（HTTP ${res.status}）`,
  });
}

/** 申请设备授权码（客户端专用） */
export async function beginDeviceLogin(): Promise<DeviceLoginInfo> {
  let res: Response;
  try {
    res = await fetch(`${apiBase()}/auth/device/code`, {
      method: 'POST',
      credentials: 'omit',
      cache: 'no-store',
      headers: clientHeaders(false),
      body: JSON.stringify({ client: 'vaimod-userscript' }),
    });
  } catch {
    throw new Error('无法连接账号服务器，请检查网络');
  }
  const data = await readJson(res);
  if (!res.ok || !data || data.ok === false) {
    throw new Error((data && typeof data.error === 'string' && data.error) || `获取授权码失败（HTTP ${res.status}）`);
  }
  if (typeof data.deviceCode !== 'string' || typeof data.userCode !== 'string' || typeof data.verificationUri !== 'string') {
    throw new Error('授权响应格式异常');
  }
  return {
    deviceCode: data.deviceCode,
    userCode: data.userCode,
    verificationUri: data.verificationUri,
    expiresIn: Math.max(60, Number(data.expiresIn) || 600),
    interval: Math.max(2, Number(data.interval) || 3),
  };
}

/** 轮询授权结果；通过后自动写入登录态 */
export async function pollDeviceLogin(deviceCode: string): Promise<DevicePollResult> {
  let res: Response;
  try {
    res = await fetch(`${apiBase()}/auth/device/token`, {
      method: 'POST',
      credentials: 'omit',
      cache: 'no-store',
      headers: clientHeaders(false),
      body: JSON.stringify({ deviceCode }),
    });
  } catch {
    return { status: 'error', message: '网络连接失败，正在重试' };
  }
  const data = await readJson(res);
  if (!res.ok || !data || data.ok === false) {
    const code = data && typeof data.code === 'string' ? data.code : '';
    const msg = (data && typeof data.error === 'string' && data.error) || `HTTP ${res.status}`;
    if (code === 'EXPIRED') return { status: 'expired', message: msg };
    return { status: 'error', message: msg };
  }
  if (data.status === 'approved') {
    const token = typeof data.token === 'string' ? data.token : '';
    const user = (data.user as AccountUser | null) || null;
    if (!token || !user) return { status: 'error', message: '授权响应缺少令牌' };
    persist(token, user);
    setState({ status: 'authenticated', token, user, error: '' });
    return { status: 'approved' };
  }
  if (data.status === 'denied') return { status: 'denied', message: '已拒绝授权' };
  return { status: 'pending' };
}

/** 退出登录：撤销服务端会话并清除本地令牌 */
export async function signOutAccount(): Promise<void> {
  const token = state.token;
  if (token) {
    try {
      await fetch(`${apiBase()}/auth/logout`, {
        method: 'POST',
        credentials: 'omit',
        cache: 'no-store',
        headers: clientHeaders(true),
      });
    } catch {
      /* 即使请求失败也清本地状态 */
    }
  }
  persist('', null);
  setState({ status: 'anonymous', token: '', user: null, error: '' });
}
