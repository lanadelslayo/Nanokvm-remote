import { ActivityIndicator, Pressable, StyleSheet, Text } from 'react-native';

export const colors = {
  background: '#0b0c10', panel: '#16181d', raised: '#262a32', line: '#353a45',
  text: '#f2f4f8', dim: '#a3abba', accent: '#4fb3ff', onAccent: '#00131f', danger: '#ff6b60',
};

export function Button({ title, onPress, primary, danger, busy }: {
  title: string;
  onPress: () => void;
  primary?: boolean;
  danger?: boolean;
  busy?: boolean;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ busy, disabled: busy }}
      disabled={busy}
      onPress={onPress}
      style={({ pressed }) => [styles.button, primary && styles.primary, pressed && styles.pressed]}
    >
      {busy ? <ActivityIndicator color={primary ? colors.onAccent : colors.text} /> : (
        <Text style={[styles.label, primary && styles.primaryLabel, danger && styles.dangerLabel]}>{title}</Text>
      )}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  button: { minHeight: 50, borderRadius: 12, backgroundColor: colors.raised, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 16, paddingVertical: 10 },
  primary: { backgroundColor: colors.accent },
  pressed: { opacity: 0.7 },
  label: { color: colors.text, fontSize: 17 },
  primaryLabel: { color: colors.onAccent, fontWeight: '600' },
  dangerLabel: { color: colors.danger },
});
