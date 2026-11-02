import axios from "axios";
import apiRoot from "./apiBase";

const memberRequestsApi = axios.create({ baseURL: `${apiRoot}/member-requests` });
memberRequestsApi.interceptors.request.use((config) => {
    const token = localStorage.getItem("memberToken");
    if (token) config.headers.Authorization = `Bearer ${token}`;
    return config;
});
memberRequestsApi.interceptors.response.use((response) => response, (error) => {
    if (error.response?.status === 401) {
        localStorage.removeItem("memberToken");
        localStorage.removeItem("memberProfile");
    }
    return Promise.reject(error);
});

export default memberRequestsApi;
