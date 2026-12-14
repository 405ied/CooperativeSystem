const configuredApiRoot = String(
    import.meta.env.VITE_API_BASE_URL || ""
).replace(/\/$/, "");

const apiRoot = import.meta.env.DEV
    ? "http://127.0.0.1:5000/api"
    : configuredApiRoot ||
      `${window.location.protocol}//${window.location.hostname}:5000/api`;

export default apiRoot;