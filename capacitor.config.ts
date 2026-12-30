import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'com.vishwasretail.workspace',
  appName: 'Vishwas Retail Workspace',
  webDir: 'dist',
  plugins: {
    FirebaseAuthentication: {
      authDomain: 'web-app-ef3c9.firebaseapp.com',
      skipNativeAuth: false,
      providers: ['phone'],
    },
  },
};

export default config;
