const configuredApiRoot = String(import.meta.env.VITE_API_BASE_URL || "").replace(/\/$/, "");

const apiRoot = configuredApiRoot ||
    `${window.location.protocol}//${window.location.hostname}:5000/api`;

export default apiRoot;
