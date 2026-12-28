import { Alert, ScrollView, StyleSheet, Text, View } from 'react-native';
import { Button, Card, ConnectionStrip, Screen } from '../components/ui';
import { config } from '../core/config';
import type { ConnectionStatus } from '../core/phone-realtime';
import { colors } from '../core/theme';

interface SettingsScreenProps {
  email: string;
  status: ConnectionStatus;
  onSignOut: () => void;
}

const statusLabels: Record<ConnectionStatus, { label: string; color: string }> = {
  connecting: { label: 'Connecting…', color: colors.warning },
  online: { label: 'Connected', color: colors.success },
  offline: { label: 'Offline — retrying', color: colors.warning },
  unauthorized: { label: 'Session expired', color: colors.danger },
};

export function SettingsScreen({ email, status, onSignOut }: SettingsScreenProps) {
  function confirmSignOut() {
    Alert.alert('Sign out of CineLink?', 'Your TVs stay paired to your account. You can sign back in anytime.', [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Sign out', style: 'destructive', onPress: onSignOut },
    ]);
  }

  const serverStatus = statusLabels[status];

  return (
    <Screen>
      <ScrollView contentContainerStyle={styles.content} showsVerticalScrollIndicator={false}>
        <Text style={styles.title}>Settings</Text>
        <Text style={styles.subtitle}>Account and app information</Text>

        <ConnectionStrip status={status === 'unauthorized' ? 'offline' : status} />

        <Card style={styles.card}>
          <Text style={styles.sectionLabel}>ACCOUNT</Text>
          <Text style={styles.fieldLabel}>Signed in as</Text>
          <Text style={styles.fieldValue} numberOfLines={1}>
            {email || 'Unknown email'}
          </Text>
          <Button
            label="Sign out"
            variant="danger"
            onPress={confirmSignOut}
            style={styles.signOut}
          />
        </Card>

        <Card style={styles.card}>
          <Text style={styles.sectionLabel}>SERVER</Text>
          <Text style={styles.fieldLabel}>Backend URL</Text>
          <Text style={styles.fieldValue} numberOfLines={2}>
            {config.backendUrl}
          </Text>
          <View style={styles.statusRow}>
            <Text style={styles.fieldLabel}>Connection</Text>
            <View style={styles.statusValue}>
              <View style={[styles.dot, { backgroundColor: serverStatus.color }]} />
              <Text style={[styles.statusText, { color: serverStatus.color }]}>
                {serverStatus.label}
              </Text>
            </View>
          </View>
        </Card>

        <Card style={styles.card}>
          <Text style={styles.sectionLabel}>ABOUT CINELINK</Text>
          <Text style={styles.aboutText}>
            Your phone sends commands; your TV plays the video directly from the link you paste. Playback
            keeps going after you close the phone app.
          </Text>
          <Text style={styles.aboutText}>
            Works with direct MP4, HLS (.m3u8) and DASH (.mpd) links the TV can reach. DRM-protected
            services and web pages that hide their stream are not supported.
          </Text>
          <Text style={styles.version}>Version 1.0.0</Text>
        </Card>
      </ScrollView>
    </Screen>
  );
}

const styles = StyleSheet.create({
  content: {
    paddingHorizontal: 20,
    paddingTop: 12,
    paddingBottom: 32,
  },
  title: {
    color: colors.text,
    fontSize: 28,
    fontWeight: '800',
  },
  subtitle: {
    color: colors.muted,
    fontSize: 14,
    marginTop: 2,
    marginBottom: 12,
  },
  card: {
    marginTop: 12,
  },
  sectionLabel: {
    color: colors.muted,
    fontSize: 12,
    fontWeight: '700',
    letterSpacing: 1.1,
    marginBottom: 12,
  },
  fieldLabel: {
    color: colors.subtle,
    fontSize: 13,
    fontWeight: '600',
  },
  fieldValue: {
    color: colors.text,
    fontSize: 16,
    fontWeight: '600',
    marginTop: 4,
  },
  signOut: {
    marginTop: 18,
  },
  statusRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginTop: 14,
  },
  statusValue: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
  },
  dot: {
    width: 8,
    height: 8,
    borderRadius: 4,
  },
  statusText: {
    fontSize: 14,
    fontWeight: '700',
  },
  aboutText: {
    color: colors.muted,
    fontSize: 14,
    lineHeight: 21,
    marginBottom: 10,
  },
  version: {
    color: colors.subtle,
    fontSize: 13,
    marginTop: 2,
  },
});
