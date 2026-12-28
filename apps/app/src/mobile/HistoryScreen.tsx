import { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, Alert, FlatList, RefreshControl, StyleSheet, Text, View } from 'react-native';
import type { Command, DeviceSummary, HistoryItem } from '@cinelink/protocol';
import { Button, Card, ConnectionStrip, ProgressBar, Screen } from '../components/ui';
import { fetchHistory, removeHistoryItem } from '../core/api';
import { errorMessage, formatTime, hostOf, progressPercent, resumePositionFor, timeAgo } from '../core/format';
import { describeCommandError } from '../core/messages';
import type { CommandOutcome, ConnectionStatus } from '../core/phone-realtime';
import { colors, radius } from '../core/theme';

interface HistoryScreenProps {
  devices: DeviceSummary[];
  status: ConnectionStatus;
  sendCommand: (deviceId: string, command: Command) => Promise<CommandOutcome>;
  onOpened: (deviceId: string) => void;
}

export function HistoryScreen({ devices, status, sendCommand, onOpened }: HistoryScreenProps) {
  const [items, setItems] = useState<HistoryItem[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [pendingItem, setPendingItem] = useState<HistoryItem | null>(null);

  const load = useCallback(async (mode: 'initial' | 'refresh') => {
    if (mode === 'refresh') setRefreshing(true);
    try {
      const fetched = await fetchHistory();
      setItems(fetched);
      setError(null);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      if (mode === 'refresh') setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    void load('initial');
  }, [load]);

  async function playOn(device: DeviceSummary, item: HistoryItem) {
    setPendingItem(null);
    setBusyId(item.id);
    try {
      const startPositionMs = resumePositionFor(item);
      const title = item.title?.trim();
      const outcome = await sendCommand(device.id, {
        type: 'play',
        item: title ? { url: item.url, title } : { url: item.url },
        ...(startPositionMs > 0 ? { startPositionMs } : {}),
      });
      if (outcome.ok) {
        onOpened(device.id);
      } else {
        Alert.alert('Could not play', describeCommandError(outcome.error));
      }
    } finally {
      setBusyId(null);
    }
  }

  function handlePlay(item: HistoryItem) {
    const online = devices.filter((device) => device.online);
    if (online.length === 0) {
      Alert.alert('No TV online', 'Open the CineLink TV app so it can connect, then try again.');
      return;
    }
    if (online.length === 1) {
      void playOn(online[0], item);
      return;
    }
    setPendingItem(item);
  }

  function confirmRemove(item: HistoryItem) {
    Alert.alert('Remove from history?', item.title || hostOf(item.url), [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Remove',
        style: 'destructive',
        onPress: () => {
          void removeHistoryItem(item.id)
            .then(() => {
              setItems((current) => current?.filter((entry) => entry.id !== item.id) ?? current);
            })
            .catch((err: unknown) => Alert.alert('Could not remove', errorMessage(err)));
        },
      },
    ]);
  }

  const onlineDevices = devices.filter((device) => device.online);

  return (
    <Screen>
      <FlatList
        data={items ?? []}
        keyExtractor={(item) => item.id}
        contentContainerStyle={styles.list}
        keyboardShouldPersistTaps="handled"
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={() => void load('refresh')}
            tintColor={colors.accent}
            colors={[colors.accent]}
          />
        }
        ListHeaderComponent={
          <View style={styles.header}>
            <Text style={styles.title}>History</Text>
            <Text style={styles.subtitle}>Recently played on your TVs</Text>
            <ConnectionStrip status={status === 'unauthorized' ? 'offline' : status} />

            {pendingItem ? (
              <Card style={styles.pickerCard}>
                <Text style={styles.pickerTitle} numberOfLines={2}>
                  Play “{pendingItem.title || hostOf(pendingItem.url)}” on which TV?
                </Text>
                {onlineDevices.map((device) => (
                  <Button
                    key={device.id}
                    label={device.name}
                    onPress={() => void playOn(device, pendingItem)}
                    disabled={busyId !== null}
                    style={styles.pickerButton}
                  />
                ))}
                <Button
                  label="Cancel"
                  variant="ghost"
                  compact
                  onPress={() => setPendingItem(null)}
                  style={styles.pickerCancel}
                />
              </Card>
            ) : null}
          </View>
        }
        ListEmptyComponent={
          items === null && !error ? (
            <View style={styles.centerBox}>
              <ActivityIndicator color={colors.accent} size="large" />
              <Text style={styles.emptyText}>Loading history…</Text>
            </View>
          ) : error ? (
            <Card style={styles.emptyCard}>
              <Text style={styles.emptyTitle}>Could not load history</Text>
              <Text style={styles.emptyText}>{error}</Text>
              <Button label="Try again" onPress={() => void load('initial')} style={styles.emptyButton} />
            </Card>
          ) : (
            <Card style={styles.emptyCard}>
              <Text style={styles.emptyTitle}>Nothing here yet</Text>
              <Text style={styles.emptyText}>
                Videos you play on a TV show up here so you can pick up where you left off.
              </Text>
            </Card>
          )
        }
        renderItem={({ item }) => {
          const resumeMs = resumePositionFor(item);
          const percent = progressPercent(item.positionMs, item.durationMs);
          return (
            <Card style={styles.card}>
              <Text style={styles.itemTitle} numberOfLines={2}>
                {item.title || hostOf(item.url)}
              </Text>
              <Text style={styles.itemMeta} numberOfLines={1}>
                {hostOf(item.url)} · {timeAgo(item.lastPlayedAt)}
              </Text>

              {item.durationMs > 0 ? (
                <View style={styles.progressWrap}>
                  <ProgressBar positionMs={item.positionMs} durationMs={item.durationMs} />
                  <View style={styles.timeRow}>
                    <Text style={styles.timeText}>
                      {formatTime(item.positionMs)} / {formatTime(item.durationMs)}
                    </Text>
                    <Text style={styles.timeText}>{Math.round(percent)}%</Text>
                  </View>
                </View>
              ) : null}

              <View style={styles.actions}>
                <Button
                  label={resumeMs > 0 ? 'Resume' : 'Play'}
                  compact
                  loading={busyId === item.id}
                  disabled={busyId !== null && busyId !== item.id}
                  onPress={() => handlePlay(item)}
                  style={styles.playAction}
                />
                <Button
                  label="Remove"
                  variant="ghost"
                  compact
                  disabled={busyId !== null}
                  onPress={() => confirmRemove(item)}
                />
              </View>
            </Card>
          );
        }}
      />
    </Screen>
  );
}

const styles = StyleSheet.create({
  list: {
    paddingHorizontal: 20,
    paddingBottom: 28,
  },
  header: {
    paddingTop: 12,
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
  pickerCard: {
    marginTop: 12,
    borderColor: colors.accent,
  },
  pickerTitle: {
    color: colors.text,
    fontSize: 16,
    fontWeight: '700',
    lineHeight: 22,
    marginBottom: 4,
  },
  pickerButton: {
    marginTop: 10,
  },
  pickerCancel: {
    marginTop: 6,
  },
  centerBox: {
    alignItems: 'center',
    paddingVertical: 48,
    gap: 12,
  },
  card: {
    marginTop: 12,
    borderRadius: radius.lg,
  },
  itemTitle: {
    color: colors.text,
    fontSize: 17,
    fontWeight: '700',
    lineHeight: 23,
  },
  itemMeta: {
    color: colors.muted,
    fontSize: 13,
    marginTop: 4,
  },
  progressWrap: {
    marginTop: 12,
    gap: 6,
  },
  timeRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
  },
  timeText: {
    color: colors.muted,
    fontSize: 12,
    fontVariant: ['tabular-nums'],
  },
  actions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginTop: 14,
  },
  playAction: {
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
    marginTop: 18,
    alignSelf: 'stretch',
  },
});
