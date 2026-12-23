import * as Haptics from 'expo-haptics';
import { useKeepAwake } from 'expo-keep-awake';
import { useMemo, useRef, useState } from 'react';
import { Alert, Pressable, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { WebView, WebViewMessageEvent } from 'react-native-webview';

import { parseOrigin } from './address';
import { consoleScript } from './generated/console';
import { colors } from './ui';

// "sign-in" covers every page that is not ours, such as Pangolin and Pocket ID.
type Mode = 'sign-in' | 'console' | 'stock';

const LEAVE_STOCK = "sessionStorage.removeItem('nanokvm-stock'); location.reload(); true;";

export function ConsoleScreen({ origin, onExit }: { origin: string; onExit: (notice?: string) => void }) {
  useKeepAwake();
  const insets = useSafeAreaInsets();
  const web = useRef<WebView<object>>(null);
  const [mode, setMode] = useState<Mode>('sign-in');
  const [host, setHost] = useState('');
  const script = useMemo(() => `window.__NANOKVM_ORIGIN__ = ${JSON.stringify(origin)};\n${consoleScript}\ntrue;`, [origin]);

  const onMessage = (event: WebViewMessageEvent) => {
    // Other pages can post messages too, so only the NanoKVM's own address is trusted.
    if (parseOrigin(event.nativeEvent.url) !== origin) return;
    let type: string;
    try {
      type = JSON.parse(event.nativeEvent.data).type;
    } catch {
      return;
    }
    if (type === 'ready') setMode('console');
    else if (type === 'stock') setMode('stock');
    else if (type === 'haptic') void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
    else if (type === 'exit') onExit();
  };

  const help = () =>
    Alert.alert(
      'Passkey not working?',
      'iOS only lets apps use passkeys for websites they are registered with, so a passkey may fail here.\n\nIn Safari, open your Pocket ID account and create a login code. Then choose another sign-in method here and enter the code.',
    );

  const inConsole = mode === 'console';
  return (
    <View style={styles.screen}>
      {!inConsole && (
        <View style={[styles.header, { paddingTop: insets.top, paddingLeft: insets.left + 8, paddingRight: insets.right + 8 }]}>
          <HeaderButton title="Back" onPress={() => (mode === 'stock' ? web.current?.injectJavaScript(LEAVE_STOCK) : onExit())} />
          <Text numberOfLines={1} style={styles.host}>{mode === 'stock' ? 'NanoKVM' : host}</Text>
          {mode === 'stock' ? <View style={styles.headerButton} /> : <HeaderButton title="Help" onPress={help} />}
        </View>
      )}
      <WebView<object>
        ref={web}
        source={{ uri: origin }}
        style={styles.web}
        originWhitelist={['https://*', 'http://*']}
        injectedJavaScriptBeforeContentLoaded={script}
        onMessage={onMessage}
        onNavigationStateChange={({ url }) => {
          setHost(parseOrigin(url)?.replace(/^https?:\/\//, '') ?? '');
          if (parseOrigin(url) !== origin) setMode('sign-in');
        }}
        onError={({ nativeEvent }) => onExit(`Could not open ${origin}: ${nativeEvent.description}`)}
        onContentProcessDidTerminate={() => web.current?.reload()}
        allowsInlineMediaPlayback
        automaticallyAdjustContentInsets={false}
        contentInsetAdjustmentBehavior="never"
        bounces={!inConsole}
        scrollEnabled={!inConsole}
        hideKeyboardAccessoryView={inConsole}
        keyboardDisplayRequiresUserAction={false}
        setSupportMultipleWindows={false}
        webviewDebuggingEnabled={__DEV__}
      />
    </View>
  );
}

function HeaderButton({ title, onPress }: { title: string; onPress: () => void }) {
  return (
    <Pressable accessibilityRole="button" onPress={onPress} style={styles.headerButton}>
      <Text style={styles.headerLabel}>{title}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: '#000' },
  web: { flex: 1, backgroundColor: '#000' },
  header: { flexDirection: 'row', alignItems: 'center', backgroundColor: colors.panel },
  headerButton: { minWidth: 64, minHeight: 44, alignItems: 'center', justifyContent: 'center' },
  headerLabel: { color: colors.accent, fontSize: 17 },
  host: { flex: 1, color: colors.dim, fontSize: 14, textAlign: 'center' },
});
