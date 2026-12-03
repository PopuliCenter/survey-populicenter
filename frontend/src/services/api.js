import axios from 'axios';
import { PRODUCTION_SERVER } from '../config/server';
import { getDeviceUid, getDeviceLabel } from '../utils/deviceId';
import { clearAuth } from '../utils/authStorage';
import { localStore } from '../utils/safeStorage';

function getBaseURL() {
  if (import.meta.env.VITE_API_URL) {
    return import.meta.env.VITE_API_URL;
  }

  // Capacitor native → langsung ke server production
  if (typeof window !== 'undefined' && window.Capacitor?.isNativePlatform?.()) {
    return PRODUCTION_SERVER;
  }

  // Browser web → relative URL (proxy via nginx)
  return '';
}

const api = axios.create({
  headers: { 'Content-Type': 'application/json' },
  timeout: 30000,
});

api.interceptors.request.use(
  (config) => {
    config.baseURL = getBaseURL();
    // Pengaman: Content-Type default instance ini adalah application/json.
    // Bila payload berupa FormData dan tipe itu dibiarkan, axios v1 mengubah
    // FormData menjadi JSON — berkas tak pernah terkirim sebagai multipart dan
    // server membalas "file wajib diunggah". Hapus agar browser yang mengisi
    // multipart/form-data lengkap dengan boundary-nya.
    if (typeof FormData !== 'undefined' && config.data instanceof FormData && config.headers) {
      if (typeof config.headers.delete === 'function') {
        config.headers.delete('Content-Type'); // AxiosHeaders (tak peduli huruf besar/kecil)
      } else {
        delete config.headers['Content-Type'];
        delete config.headers['content-type'];
      }
    }
    const token = localStore.getItem('token');
    if (token) config.headers.Authorization = `Bearer ${token}`;
    // Identitas perangkat — untuk kunci perangkat (1 user = 1 device) di server.
    const deviceUid = getDeviceUid();
    if (deviceUid) {
      config.headers['X-Device-Id'] = deviceUid;
      const label = getDeviceLabel();
      if (label) config.headers['X-Device-Label'] = label;
    }
    return config;
  },
  (error) => Promise.reject(error)
);

api.interceptors.response.use(
  (response) => response,
  (error) => {
    // keepLoginOn401: pemanggil menangani 401-nya sendiri (sesi PENGISIAN yang
    // kedaluwarsa, bukan masa masuk akun) — TPD jangan dikeluarkan dari akun.
    if (error.response?.status === 401 && !error.config?.keepLoginOn401) {
      if (!window.location.pathname.includes('/login')) {
        clearAuth({ keepUserData: true }); // sesi habis: hapus sesi, simpan cermin draf (berkunci id pengguna)
        window.location.href = '/login';
      }
    }
    return Promise.reject(error);
  }
);

export default api;
