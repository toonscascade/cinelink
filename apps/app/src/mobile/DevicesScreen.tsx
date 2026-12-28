import { useState } from 'react';
import { Alert, FlatList, RefreshControl, StyleSheet, Text, View } from 'react-native';
import type { DeviceSummary, PlaybackState } from '@cinelink/protocol';
import { Button, Card, ConnectionStrip, Pill, ProgressBar, Screen } from '../components/ui';
import { formatTime, hostOf, timeAgo } from '../core/format';
import type { ConnectionStatus } from '../core/phone-realtime';
import { colors, radius } from '../core/theme';

interface DevicesScreenProps {
  devices: DeviceSummary[];
  status: ConnectionStatus;
  onPair: () => void;
  onOpen: (deviceId: string) => void;
  onRefresh: () => Promise<void>;
  onUnpair: (deviceId: string) => Promise<string | null>;
}

function stateSummary(state: PlaybackState | null): string {
  if (!state || !state.item) return 'Nothing playing yet';
  const title = state.item.title || hostOf(state.item.url);
  const label =
    state.status === 'playing'
      ? 'Playing'
      : state.status === 'paused'
        ? 'Paused'
        : state.status === 'loading'
          ? 'Loading'
          : state.status === 'ended'
            ? 'Finished'
            : state.status === 'error'
              ? 'Playback error'
              : 'Stopped';
  return `${label} · ${title}`;
}

export function DevicesScreen({
  devices,
  status,
  onPair,
  onOpen,
  onRefresh,
  onUnpair,
}: DevicesScreenProps) {
  const [refreshing, setRefreshing] = useState(false);

  async function handleRefresh() {
    setRefreshing(true);
    try {
      await onRefresh();
    } finally {
      setRefreshing(false);
    }
  }

  function confirmUnpair(device: DeviceSummary) {
    Alert.alert(
      'Unpair this TV?',
      `"${device.name}" will stop accepting commands until you pair it again.`,
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Unpair',
          style: 'destructive',
          onPress: () => {
            void onUnpair(device.id).then((error) => {
              if (error) Alert.alert('Could not unpair', error);
            });
          },
        },
      ],
    );
  }

  return (
    <Screen>
      <FlatList
        data={devices}
        keyExtractor={(device) => device.id}
        contentContainerStyle={styles.list}
        refreshControl={
          <RefreshControl refreshing={refreshing} onRefresh={() => void handleRefresh()} tintColor={colors.accent} colors={[colors.accent]} />
        }
        ListHeaderComponent={
          <View style={styles.header}>
            <View style={styles.titleRow}>
              <View style={styles.flex}>
                <Text style={styles.title}>Devices</Text>
                <Text style={styles.subtitle}>Your paired TVs</Text>
              </View>
              {devices.length > 0 ? <Button label="+ Pair TV" compact onPress={onPair} /> : null}
            </View>
            <ConnectionStrip status={status === 'unauthorized' ? 'offline' : status} />
          </View>
        }
        ListEmptyComponent={
          <Card style={styles.emptyCard}>
            <Text style={styles.emptyTitle}>No TVs paired yet</Text>
            <Text style={styles.emptyText}>
              Open the CineLink app on your Android TV, then scan the QR code or enter the 6-character
              code shown on the TV.
            </Text>
            <Button label="Pair a TV" onPress={onPair} style={styles.emptyButton} />
          </Card>
        }
        renderItem={({ item: device }) => (
          <Card style={styles.card}>
            <View style={styles.cardHeader}>
              <Text style={styles.deviceName} numberOfLines={1}>
                {device.name}
              </Text>
              <Pill
                label={device.online ? 'Online' : 'Offline'}
                tone={device.online ? 'success' : 'neutral'}
              />
            </View>

            <Text style={styles.stateText} numberOfLines={2}>
              {stateSummary(device.state)}
            </Text>

            {device.state?.item && device.state.durationMs > 0 ? (
              <View style={styles.progressWrap}>
                <ProgressBar positionMs={device.state.positionMs} durationMs={device.state.durationMs} />
                <Text style={styles.progressLabel}>
                  {formatTime(device.state.positionMs)} / {formatTime(device.state.durationMs)}
                </Text>
              </View>
            ) : null}

            <Text style={styles.meta}>
              {device.online
                ? 'Ready for commands'
                : device.lastSeenAt
                  ? `Last seen ${timeAgo(device.lastSeenAt)}`
                  : 'Never connected'}
            </Text>

            <View style={styles.actions}>
              <Button
                label="Open remote"
                compact
                onPress={() => onOpen(device.id)}
                style={styles.primaryAction}
              />
              <Button label="Unpair" variant="danger" compact onPress={() => confirmUnpair(device)} />
            </View>
          </Card>
        )}
      />
    </Screen>
  );
}

const styles = StyleSheet.create({
  flex: {
    flex: 1,
  },
  list: {
    paddingHorizontal: 20,
    paddingBottom: 28,
  },
  header: {
    paddingTop: 12,
    paddingBottom: 4,
  },
  titleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    marginBottom: 12,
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
  },
  card: {
    marginTop: 12,
    borderRadius: radius.lg,
  },
  cardHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
  },
  deviceName: {
    flex: 1,
    color: colors.text,
    fontSize: 18,
    fontWeight: '700',
  },
  stateText: {
    color: colors.text,
    fontSize: 15,
    marginTop: 10,
    lineHeight: 20,
  },
  progressWrap: {
    marginTop: 10,
    gap: 5,
  },
  progressLabel: {
    color: colors.muted,
    fontSize: 12,
    fontVariant: ['tabular-nums'],
  },
  meta: {
    color: colors.subtle,
    fontSize: 13,
    marginTop: 8,
  },
  actions: {
    flexDirection: 'row',
    gap: 10,
    marginTop: 14,
  },
  primaryAction: {
    flex: 1,
  },
  emptyCard: {
    marginTop: 16,
    alignItems: 'center',
    paddingVertical: 28,
    paddingHorizontal: 22,
  },
  emptyTitle: {
    color: colors.text,
    fontSize: 19,
    fontWeight: '700',
  },
  emptyText: {
    color: colors.muted,
    fontSize: 15,
    lineHeight: 22,
    textAlign: 'center',
    marginTop: 8,
  },
  emptyButton: {
    marginTop: 20,
    alignSelf: 'stretch',
  },
});
