import * as SecureStore from 'expo-secure-store';
import { StatusBar } from 'expo-status-bar';
import { useEffect, useState } from 'react';
import { View } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import ClientCert from './modules/client-cert';
import { rewrapCertificate, WRAP_PASSWORD } from './src/certificate';
import { ConsoleScreen } from './src/ConsoleScreen';
import { SetupScreen } from './src/SetupScreen';
import { colors } from './src/ui';

const ORIGIN_KEY = 'nanokvm-origin';

export default function App() {
  const [ready, setReady] = useState(false);
  const [origin, setOrigin] = useState('');
  const [certificate, setCertificate] = useState<string | null>(null);
  const [notice, setNotice] = useState('');
  const [connected, setConnected] = useState(false);

  // The certificate has to be in place before the web view opens its first connection.
  useEffect(() => {
    (async () => {
      try {
        // Set only by ci/app-check.mjs. Metro removes this from normal builds.
        if (process.env.EXPO_PUBLIC_TEST_P12) {
          setCertificate(await ClientCert.importCertificate(rewrapCertificate(process.env.EXPO_PUBLIC_TEST_P12, 'secret'), WRAP_PASSWORD));
          await ClientCert.loadCertificate();
          setOrigin(process.env.EXPO_PUBLIC_TEST_ORIGIN!);
          setConnected(true);
          setReady(true);
          return;
        }
        const saved = await SecureStore.getItemAsync(ORIGIN_KEY);
        setCertificate(await ClientCert.loadCertificate());
        if (saved) {
          setOrigin(saved);
          setConnected(true);
        }
      } catch (error) {
        setNotice(error instanceof Error ? error.message : String(error));
      }
      setReady(true);
    })();
  }, []);

  const connect = (next: string) => {
    setOrigin(next);
    setNotice('');
    setConnected(true);
    // Losing this only means typing the address again.
    SecureStore.setItemAsync(ORIGIN_KEY, next).catch(() => {});
  };

  return (
    <SafeAreaProvider>
      <StatusBar style="light" />
      {!ready ? <View style={{ flex: 1, backgroundColor: colors.background }} /> : connected ? (
        <ConsoleScreen
          origin={origin}
          onExit={(message = '') => {
            setNotice(message);
            setConnected(false);
          }}
        />
      ) : (
        <SetupScreen origin={origin} certificate={certificate} notice={notice} onCertificate={setCertificate} onConnect={connect} />
      )}
    </SafeAreaProvider>
  );
}
