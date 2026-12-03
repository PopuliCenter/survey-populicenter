import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'com.populicenter.survey',
  appName: 'Survei Populi Center',
  webDir: 'dist',
  server: {
    cleartext: true,
    // JANGAN ubah androidScheme — biarkan default 'https' agar localStorage persist
  },
  plugins: {
    CapacitorHttp: {
      // Native HTTP engine — bypass CORS di WebView sepenuhnya
      enabled: true,
    },
    SplashScreen: {
      launchShowDuration: 2000,
      launchAutoHide: true,
      backgroundColor: '#141312', // sama dengan surface.page di palette.js
      showSpinner: true,
      spinnerColor: '#f36523',
      androidScaleType: 'CENTER_CROP',
    },
    StatusBar: {
      // Nilai awal untuk tema bawaan (gelap); sesudah itu themeMode.js yang mengatur.
      style: 'DARK',
      backgroundColor: '#1c1b19',
    },
    LocalNotifications: {
      // Ikon KECIL default (siluet putih) + warna aksen untuk notifikasi lokal
      // (cermin push saat aplikasi di depan). Tanpa ini → kotak kosong.
      smallIcon: 'ic_stat_notify',
      iconColor: '#EA580C',
    },
  },
  android: {
    // Mixed content dimatikan (keamanan rilis): aset di-bundle (skema capacitor)
    // & API lewat CapacitorHttp native, jadi tak ada subresource HTTP di laman
    // HTTPS. Catatan: bila SUATU SAAT memakai live-reload dev via server.url
    // berbasis http, set true sementara untuk dev saja.
    allowMixedContent: false,
    captureInput: true,
    // webContentsDebuggingEnabled sengaja TIDAK di-set:
    // Capacitor otomatis MENONAKTIFKAN inspeksi WebView di build "release"
    // (apk rilis) dan hanya mengaktifkannya di build "debug". Menyetelnya
    // ke true secara eksplisit justru memaksa debugging menyala di rilis.
  },
};

export default config;
