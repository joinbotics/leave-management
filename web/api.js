const config = window.APP_CONFIG || {};

export async function api(action, data = {}) {
  const response = await fetch(config.apiUrl, {
    method: "POST",
    headers: { "Content-Type": "text/plain;charset=utf-8" },
    body: JSON.stringify({
      action,
      token: sessionStorage.getItem("token"),
      ...data
    })
  });
  return response.json();
}

export function clearSession() {
  sessionStorage.removeItem("token");
  sessionStorage.removeItem("role");
  sessionStorage.removeItem("employeeId");
}
