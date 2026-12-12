export async function api(path, options = {}) {
  const headers = { 'Content-Type': 'application/json' };
  const token = localStorage.getItem('qr-token');
  if (options.auth && token) headers.Authorization = `Bearer ${token}`;

  try {
    const response = await fetch(path, {
      method: options.method || 'GET',
      headers,
      body: options.body ? JSON.stringify(options.body) : undefined,
    });
    let data;
    try {
      data = await response.json();
    } catch {
      data = { ok: false, message: '服务返回异常，请稍后重试' };
    }
    return { status: response.status, data };
  } catch {
    return { status: 0, data: { ok: false, message: '无法连接到服务，请检查后端是否已启动' } };
  }
}
