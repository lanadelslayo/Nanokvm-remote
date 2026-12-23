import * as DocumentPicker from 'expo-document-picker';
import { useState } from 'react';
import { Alert, KeyboardAvoidingView, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import ClientCert from '../modules/client-cert';
import { parseOrigin } from './address';
import { rewrapCertificate, WRAP_PASSWORD } from './certificate';
import { Button, colors } from './ui';

export function SetupScreen({ origin, certificate, notice, onCertificate, onConnect }: {
  origin: string;
  certificate: string | null;
  notice: string;
  onCertificate: (name: string | null) => void;
  onConnect: (origin: string) => void;
}) {
  const insets = useSafeAreaInsets();
  const [address, setAddress] = useState(origin);
  const [error, setError] = useState(notice);
  const [file, setFile] = useState<{ data: string; name: string } | null>(null);
  const [password, setPassword] = useState('');
  const [importing, setImporting] = useState(false);

  const connect = async () => {
    const parsed = parseOrigin(address);
    if (!parsed) return setError('Enter the address you use in Safari, such as kvm.example.com.');
    // A chosen file is meant to be used, even if "Add certificate" was not tapped.
    if (file && !(await importFile())) return;
    onConnect(parsed);
  };

  const choose = async () => {
    setError('');
    try {
      const result = await DocumentPicker.getDocumentAsync({ type: 'application/x-pkcs12', copyToCacheDirectory: true });
      if (result.canceled) return;
      const { uri, name } = result.assets[0];
      setFile({ data: await ClientCert.takeFile(uri), name });
    } catch (failure) {
      setError(messageOf(failure));
    }
  };

  const importFile = async (): Promise<boolean> => {
    if (!file) return false;
    setImporting(true);
    setError('');
    try {
      onCertificate(await ClientCert.importCertificate(rewrapCertificate(file.data, password), WRAP_PASSWORD));
      setFile(null);
      setPassword('');
      return true;
    } catch (failure) {
      setError(messageOf(failure));
      return false;
    } finally {
      setImporting(false);
    }
  };

  const remove = () =>
    Alert.alert('Remove certificate?', 'You will need the .p12 file to add it again.', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Remove',
        style: 'destructive',
        onPress: () => ClientCert.removeCertificate().then(() => onCertificate(null), (failure) => setError(messageOf(failure))),
      },
    ]);

  return (
    <KeyboardAvoidingView behavior="padding" style={styles.screen}>
      <ScrollView
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={[styles.content, { paddingTop: insets.top + 32, paddingBottom: insets.bottom + 24 }]}
      >
        <Text accessibilityRole="header" style={styles.title}>NanoKVM Remote</Text>

        <Text style={styles.heading}>Address</Text>
        <TextInput
          accessibilityLabel="NanoKVM address"
          autoCapitalize="none"
          autoCorrect={false}
          keyboardType="url"
          onChangeText={setAddress}
          onSubmitEditing={connect}
          placeholder="kvm.example.com"
          placeholderTextColor={colors.dim}
          returnKeyType="go"
          style={styles.input}
          value={address}
        />

        <Text style={styles.heading}>Client certificate</Text>
        {certificate ? (
          <View style={styles.card}>
            <Text style={styles.name}>{certificate}</Text>
            <Button title="Remove certificate" danger onPress={remove} />
          </View>
        ) : file ? (
          <View style={styles.card}>
            <Text style={styles.name}>{file.name}</Text>
            <TextInput
              accessibilityLabel="Certificate password"
              autoCapitalize="none"
              autoCorrect={false}
              onChangeText={setPassword}
              onSubmitEditing={connect}
              placeholder="Password (leave blank if none)"
              placeholderTextColor={colors.dim}
              secureTextEntry
              style={styles.input}
              value={password}
            />
            <Button title="Choose another file" onPress={choose} />
          </View>
        ) : (
          <View style={styles.card}>
            <Text style={styles.detail}>
              Needed if your proxy uses mTLS. iOS does not share certificates installed in Settings with apps, so add the .p12 file here. It stays in this iPhone’s Keychain.
            </Text>
            <Button title="Choose .p12 file" onPress={choose} />
          </View>
        )}

        {!!error && <Text accessibilityRole="alert" style={styles.error}>{error}</Text>}
        <Button title={file ? 'Add certificate and connect' : 'Connect'} primary busy={importing} onPress={connect} />
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

function messageOf(failure: unknown) {
  return failure instanceof Error ? failure.message : String(failure);
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.background },
  content: { width: '100%', maxWidth: 520, alignSelf: 'center', paddingHorizontal: 20, gap: 12 },
  title: { color: colors.text, fontSize: 30, fontWeight: '700', marginBottom: 8 },
  heading: { color: colors.dim, fontSize: 15, marginTop: 8 },
  input: { minHeight: 50, borderRadius: 12, borderWidth: 1, borderColor: colors.line, backgroundColor: colors.panel, color: colors.text, fontSize: 17, paddingHorizontal: 14 },
  card: { borderRadius: 14, backgroundColor: colors.panel, padding: 14, gap: 10 },
  name: { color: colors.text, fontSize: 17 },
  detail: { color: colors.dim, fontSize: 15, lineHeight: 21 },
  error: { color: colors.danger, fontSize: 15, lineHeight: 21 },
});
