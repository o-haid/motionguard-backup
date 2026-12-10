export async function api(path, { method = 'GET', body, signal } = {}) {
  let response;
  try {
    response = await fetch(`/api${path}`, {
      method, credentials: 'same-origin', signal,
      headers: { 'Content-Type': 'application/json', 'X-MotionGuard-Client': 'web' },
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    });
  } catch (error) {
    if (error.name === 'AbortError') throw error;
    throw new Error('Немає з’єднання із сервером. Спробуйте ще раз.');
  }
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    const error = new Error(data.message || 'Не вдалося виконати запит.');
    error.status = response.status;
    error.code = data.code;
    error.fields = data.fields || {};
    throw error;
  }
  return data;
}

export async function uploadRecording(path, file) {
  if (!file || file.size > 150*1024*1024) throw new Error('Оберіть відео розміром до 150 МБ.');
  const type = file.name.toLowerCase().endsWith('.webm') ? 'video/webm' : 'video/mp4';
  const response = await fetch(`/api${path}`, {
    method:'POST',headers:{'Content-Type':type,'X-MotionGuard-Client':'web'},body:file,
  });
  const data = await response.json();
  if (!response.ok) throw new Error(data.message || 'Відео не вдалося завантажити.');
  return data.id;
}
