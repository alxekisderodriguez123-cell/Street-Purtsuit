import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'com.streetpursuit.game',
  appName: 'Street Pursuit',
  webDir: 'dist',
  backgroundColor: '#0b0f17',
  zoomEnabled: false,
  server: {
    androidScheme: 'https',
  },
  android: {
    backgroundColor: '#0b0f17',
    allowMixedContent: false,
    captureInput: false,
    webContentsDebuggingEnabled: false,
    zoomEnabled: false,
  },
};

export default config;
