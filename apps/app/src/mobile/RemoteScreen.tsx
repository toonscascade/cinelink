import { useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import {
  mediaUrlSchema,
  type Command,
  type DeviceSummary,
  type PlaybackStatus,
} from '@cinelink/protocol';
import {
  Button,
  Card,
  ConnectionStrip,
  Field,
  Pill,
  ProgressBar,
  Screen,
  SectionTitle,
} from '../components/ui';
import { formatTime, hostOf } from '../core/format';
import { describeCommandError } from '../core/messages';
import type { CommandOutcome, ConnectionStatus } from '../core/phone-realtime';
import { colors, radius } from '../core/theme';

interface RemoteScreenProps {
  device: DeviceSummary | undefined;
  status: ConnectionStatus;
  sendCommand: (deviceId: string, command: Command) => Promise<CommandOutcome>;
  onBack: () => void;
}

const SPEEDS = [0.75, 1, 1.25, 1.5, 2];
const SEEK_STEP_MS = 10_000;

const statusPills: Record<
  PlaybackStatus,
  { label: string; tone: 'neutral' | 'success' | 'warning' | 'info' | 'danger' }
> = {
  idle: { label: 'Stopped', tone: 'neutral' },
  loading: { label: 'Loading', tone: 'info' },
  playing: { label: 'Playing', tone: 'success' },
  paused: { label: 'Paused', tone: 'warning' },
  ended: { label: 'Finished', tone: 'info' },
  error: { label: 'Error', tone: 'danger' },
};

export function RemoteScreen({ device, status, sendCommand, onBack }: RemoteScreenProps) {
  const [busy, setBusy] = useState<string | null>(null);
  const [commandError, setCommandError] = useState<string | null>(null);
  const [url, setUrl] = useState('');
  const [title, setTitle] = useState('');
  const [formError, setFormError] = useState<string | null>(null);

  if (!device) {
    return (
      <Screen>
        <View style={styles.content}>
          <Pressable accessibilityRole="button" onPress={onBack} hitSlop={12} style={styles.backButton}>
            <Text style={styles.backText}>‹ Devices</Text>
          </Pressable>
          <Card style={styles.missingCard}>
            <Text style={styles.itemTitle}>This TV is no longer paired</Text>
            <Text style={styles.mutedText}>
              It may have been removed from another device. Pair it again from the Devices tab.
            </Text>
            <Button label="Back to devices" onPress={onBack} style={styles.missingButton} />
          </Card>
        </View>
      </Screen>
    );
  }

  const online = device.online;
  const connected = status === 'online';
  const state = device.state;
  const hasItem = Boolean(state?.item);
  const playback = state?.status ?? 'idle';
  const locked = busy !== null;
  const itemTitle = state?.item ? state.item.title || hostOf(state.item.url) : '';
  const pill = statusPills[playback];
  const volume = state?.volume ?? 1;

  async function run(label: string, command: Command): Promise<boolean> {
    if (!device) return false;
    setBusy(label);
    setCommandError(null);
    try {
      const outcome = await sendCommand(device.id, command);
      if (!outcome.ok) {
        setCommandError(describeCommandError(outcome.error));
        return false;
      }
      return true;
    } finally {
      setBusy(null);
    }
  }

  function togglePlayback() {
    const command: Command = playback === 'playing' ? { type: 'pause' } : { type: 'resume' };
    void run('toggle', command);
  }

  function seekBy(deltaMs: number) {
    const base = state?.positionMs ?? 0;
    const duration = state?.durationMs ?? 0;
    let target = Math.max(0, base + deltaMs);
    if (duration > 0) target = Math.min(target, duration);
    void run('seek', { type: 'seek', positionMs: Math.round(target) });
  }

  function changeVolume(delta: number) {
    const next = Math.min(1, Math.max(0, Math.round((volume + delta) * 10) / 10));
    if (next === volume) return;
    void run('volume', { type: 'setVolume', volume: next });
  }

  async function playFromForm() {
    const parsedUrl = mediaUrlSchema.safeParse(url);
    if (!parsedUrl.success) {
      setFormError(parsedUrl.error.issues[0]?.message ?? 'Enter a valid video URL.');
      return;
    }
    const trimmedTitle = title.trim();
    if (trimmedTitle.length > 200) {
      setFormError('Title must be 200 characters or fewer.');
      return;
    }
    setFormError(null);
    const item = trimmedTitle ? { url: parsedUrl.data, title: trimmedTitle } : { url: parsedUrl.data };
    const ok = await run('play', { type: 'play', item });
    if (ok) setTitle('');
  }

  const toggleLabel = playback === 'playing' ? 'Pause' : playback === 'ended' ? 'Replay' : 'Resume';
  const toggleDisabled = !online || !connected || !hasItem || playback === 'error' || locked;
  const seekDisabled = !online || !connected || !hasItem || playback === 'loading' || locked;
  const speedDisabled = !online || !connected || !hasItem || locked;
  const volumeDisabled = !online || !connected || locked;
  const playDisabled = !online || !connected || locked || url.trim().length === 0;

  return (
    <Screen>
      <ScrollView
        contentContainerStyle={styles.content}
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}
      >
        <View style={styles.topRow}>
          <Pressable accessibilityRole="button" onPress={onBack} hitSlop={12} style={styles.backButton}>
            <Text style={styles.backText}>‹ Devices</Text>
          </Pressable>
          <Pill label={online ? 'Online' : 'Offline'} tone={online ? 'success' : 'neutral'} />
        </View>

        <Text style={styles.deviceName} numberOfLines={1}>
          {device.name}
        </Text>

        <ConnectionStrip status={status === 'unauthorized' ? 'offline' : status} />

        {!online ? (
          <Card style={styles.offlineCard}>
            <Text style={styles.offlineTitle}>TV is offline</Text>
            <Text style={styles.mutedText}>
              Open the CineLink TV app on your TV. It reconnects on its own as soon as it is running.
            </Text>
          </Card>
        ) : null}

        <Card style={styles.card}>
          <View style={styles.cardTitleRow}>
            <Text style={styles.sectionLabel}>NOW PLAYING</Text>
            {hasItem ? <Pill label={pill.label} tone={pill.tone} /> : null}
          </View>

          {state?.item ? (
            <>
              <Text style={styles.itemTitle} numberOfLines={2}>
                {itemTitle}
              </Text>
              <Text style={styles.itemHost} numberOfLines={1}>
                {hostOf(state.item.url)}
              </Text>
              <View style={styles.progressWrap}>
                <ProgressBar positionMs={state.positionMs} durationMs={state.durationMs} height={6} />
                <View style={styles.timeRow}>
                  <Text style={styles.timeText}>{formatTime(state.positionMs)}</Text>
                  <Text style={styles.timeText}>
                    {state.durationMs > 0 ? formatTime(state.durationMs) : '--:--'}
                  </Text>
                </View>
              </View>
              {state.status === 'error' && state.error ? (
                <Text style={styles.errorText}>{state.error}</Text>
              ) : null}
            </>
          ) : (
            <>
              <Text style={styles.itemTitle}>Nothing playing</Text>
              <Text style={styles.mutedText}>
                Paste a direct video link below and press “Play on TV”.
              </Text>
            </>
          )}
        </Card>

        <Card style={styles.card}>
          <Text style={styles.sectionLabel}>REMOTE</Text>

          <Button
            label={toggleLabel}
            onPress={togglePlayback}
            disabled={toggleDisabled}
            loading={busy === 'toggle'}
          />

          <View style={styles.row}>
            <Button
              label={`−${SEEK_STEP_MS / 1000}s`}
              variant="secondary"
              compact={false}
              onPress={() => seekBy(-SEEK_STEP_MS)}
              disabled={seekDisabled}
              style={styles.flexButton}
            />
            <Button
              label={`+${SEEK_STEP_MS / 1000}s`}
              variant="secondary"
              onPress={() => seekBy(SEEK_STEP_MS)}
              disabled={seekDisabled}
              style={styles.flexButton}
            />
            <Button
              label="Stop"
              variant="danger"
              onPress={() => void run('stop', { type: 'stop' })}
              loading={busy === 'stop'}
              disabled={!online || !connected || !hasItem || playback === 'idle' || locked}
              style={styles.flexButton}
            />
          </View>

          <View style={styles.controlBlock}>
            <View style={styles.controlHeader}>
              <Text style={styles.controlLabel}>Speed</Text>
              <Text style={styles.controlValue}>{state?.speed ?? 1}x</Text>
            </View>
            <View style={styles.chipRow}>
              {SPEEDS.map((speed) => {
                const active = (state?.speed ?? 1) === speed;
                return (
                  <Pressable
                    key={speed}
                    accessibilityRole="button"
                    accessibilityState={{ selected: active, disabled: speedDisabled }}
                    disabled={speedDisabled}
                    onPress={() => void run(`speed-${speed}`, { type: 'setSpeed', speed })}
                    style={[
                      styles.chip,
                      active && styles.chipActive,
                      speedDisabled && !active && styles.chipDisabled,
                    ]}
                  >
                    <Text style={[styles.chipText, active && styles.chipTextActive]}>{speed}x</Text>
                  </Pressable>
                );
              })}
            </View>
          </View>

          <View style={styles.controlBlock}>
            <View style={styles.controlHeader}>
              <Text style={styles.controlLabel}>TV volume</Text>
              <Text style={styles.controlValue}>{Math.round(volume * 100)}%</Text>
            </View>
            <View style={styles.volumeRow}>
              <Button
                label="−"
                variant="secondary"
                compact
                onPress={() => changeVolume(-0.1)}
                disabled={volumeDisabled || volume <= 0}
                accessibilityLabel="Volume down"
                style={styles.volumeButton}
              />
              <View style={styles.volumeTrack}>
                <ProgressBar
                  positionMs={Math.round(volume * 100)}
                  durationMs={100}
                  height={8}
                />
              </View>
              <Button
                label="+"
                variant="secondary"
                compact
                onPress={() => changeVolume(0.1)}
                disabled={volumeDisabled || volume >= 1}
                accessibilityLabel="Volume up"
                style={styles.volumeButton}
              />
            </View>
          </View>

          {commandError ? (
            <View style={styles.errorBox}>
              <Text style={styles.errorText}>{commandError}</Text>
            </View>
          ) : null}
        </Card>

        <Card style={styles.card}>
          <SectionTitle>Play a video URL</SectionTitle>
          <Field
            label="Video URL"
            value={url}
            onChangeText={(text) => {
              setUrl(text);
              if (formError) setFormError(null);
            }}
            placeholder="https://example.com/movie.mp4"
            autoCapitalize="none"
            autoCorrect={false}
            autoComplete="off"
            keyboardType="url"
            returnKeyType="next"
          />
          <Field
            label="Title (optional)"
            value={title}
            onChangeText={setTitle}
            placeholder="Movie night"
            maxLength={200}
            returnKeyType="done"
            onSubmitEditing={() => void playFromForm()}
            containerStyle={styles.titleField}
          />

          {formError ? (
            <View style={styles.errorBox}>
              <Text style={styles.errorText}>{formError}</Text>
            </View>
          ) : null}

          <Button
            label={online ? 'Play on TV' : 'TV is offline'}
            onPress={() => void playFromForm()}
            disabled={playDisabled}
            loading={busy === 'play'}
            style={styles.playButton}
          />
          <Text style={styles.hint}>
            Direct MP4, HLS (.m3u8) and DASH (.mpd) links work when the TV can reach them. DRM-protected
            services and web pages that hide their video stream are not supported.
          </Text>
        </Card>
      </ScrollView>
    </Screen>
  );
}

const styles = StyleSheet.create({
  content: {
    paddingHorizontal: 20,
    paddingTop: 6,
    paddingBottom: 32,
  },
  topRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 2,
  },
  backButton: {
    alignSelf: 'flex-start',
    paddingVertical: 6,
    paddingRight: 12,
  },
  backText: {
    color: colors.accent,
    fontSize: 16,
    fontWeight: '600',
  },
  deviceName: {
    color: colors.text,
    fontSize: 28,
    fontWeight: '800',
    marginBottom: 10,
  },
  card: {
    marginTop: 12,
    padding: 16,
  },
  offlineCard: {
    marginTop: 12,
    borderColor: colors.warningSoft,
    backgroundColor: colors.surface,
  },
  offlineTitle: {
    color: colors.warning,
    fontSize: 15,
    fontWeight: '700',
    marginBottom: 4,
  },
  cardTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
    marginBottom: 10,
  },
  sectionLabel: {
    color: colors.muted,
    fontSize: 12,
    fontWeight: '700',
    letterSpacing: 1.1,
    marginBottom: 10,
  },
  itemTitle: {
    color: colors.text,
    fontSize: 19,
    fontWeight: '700',
    lineHeight: 25,
  },
  itemHost: {
    color: colors.muted,
    fontSize: 13,
    marginTop: 3,
  },
  mutedText: {
    color: colors.muted,
    fontSize: 14,
    lineHeight: 20,
    marginTop: 6,
  },
  progressWrap: {
    marginTop: 14,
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
  row: {
    flexDirection: 'row',
    gap: 10,
    marginTop: 10,
  },
  flexButton: {
    flex: 1,
    paddingHorizontal: 8,
  },
  controlBlock: {
    marginTop: 18,
  },
  controlHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 8,
  },
  controlLabel: {
    color: colors.muted,
    fontSize: 13,
    fontWeight: '600',
  },
  controlValue: {
    color: colors.text,
    fontSize: 13,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
  },
  chipRow: {
    flexDirection: 'row',
    gap: 8,
  },
  chip: {
    flex: 1,
    minHeight: 40,
    borderRadius: radius.pill,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surfaceAlt,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 6,
  },
  chipActive: {
    backgroundColor: colors.accentSoft,
    borderColor: colors.accent,
  },
  chipDisabled: {
    opacity: 0.45,
  },
  chipText: {
    color: colors.muted,
    fontSize: 14,
    fontWeight: '700',
  },
  chipTextActive: {
    color: colors.text,
  },
  volumeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  volumeButton: {
    width: 46,
    paddingHorizontal: 0,
  },
  volumeTrack: {
    flex: 1,
  },
  errorBox: {
    backgroundColor: colors.dangerSoft,
    borderRadius: radius.md,
    paddingHorizontal: 12,
    paddingVertical: 10,
    marginTop: 12,
  },
  errorText: {
    color: colors.danger,
    fontSize: 14,
    lineHeight: 20,
  },
  titleField: {
    marginTop: 12,
  },
  playButton: {
    marginTop: 16,
  },
  hint: {
    color: colors.subtle,
    fontSize: 12,
    lineHeight: 18,
    marginTop: 12,
  },
  missingCard: {
    marginTop: 18,
  },
  missingButton: {
    marginTop: 16,
  },
});
