import { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, StyleSheet, Text, View } from 'react-native';
import { useEventListener } from 'expo';
import { useKeepAwake } from 'expo-keep-awake';
import { useVideoPlayer, VideoView } from 'expo-video';
import {
  EMPTY_PLAYBACK_STATE,
  type Command,
  type MediaItem,
  type PlaybackState,
} from '@cinelink/protocol';
import { BrandMark, ProgressBar } from '../components/ui';
import { formatTime, hostOf } from '../core/format';
import { colors, radius } from '../core/theme';
import { TvRealtime, type TvConnectionStatus } from '../core/tv-realtime';

interface CommandResult {
  ok: boolean;
  error?: string;
}

/** Full-screen TV player. Streams directly from the source URL and accepts commands over WebSocket. */
export function TvPlayerScreen({
  deviceToken,
  onUnpaired,
}: {
  deviceToken: string;
  onUnpaired: () => void;
}) {
  useKeepAwake();
  const player = useVideoPlayer(null, (setup) => {
    setup.timeUpdateEventInterval = 1;
  });

  const [connection, setConnection] = useState<TvConnectionStatus>('connecting');
  const [uiState, setUiState] = useState<PlaybackState>(EMPTY_PLAYBACK_STATE);

  const stateRef = useRef<PlaybackState>(EMPTY_PLAYBACK_STATE);
  const itemRef = useRef<MediaItem | null>(null);
  // Non-null while a freshly requested source is loading; holds where playback should start.
  const pendingStartRef = useRef<number | null>(null);
  const wantPlayingRef = useRef(false);
  const loadSeqRef = useRef(0);
  const lastSigRef = useRef('');
  const lastEmitRef = useRef(0);
  const realtimeRef = useRef<TvRealtime | null>(null);

  function currentPositionMs(): number {
    const seconds = player.currentTime;
    return Number.isFinite(seconds) && seconds > 0 ? Math.round(seconds * 1000) : 0;
  }

  function currentDurationMs(): number {
    const seconds = player.duration;
    return Number.isFinite(seconds) && seconds > 0 ? Math.round(seconds * 1000) : 0;
  }

  // Position-only updates are throttled; status, item, speed, volume and error changes go out at once.
  function emit(next: PlaybackState, force = false): void {
    stateRef.current = next;
    setUiState(next);
    const now = Date.now();
    const signature = [
      next.status,
      next.item?.url ?? '',
      next.item?.title ?? '',
      next.speed,
      next.volume,
      next.error ?? '',
    ].join('|');
    if (!force && signature === lastSigRef.current && now - lastEmitRef.current < 1500) return;
    lastSigRef.current = signature;
    lastEmitRef.current = now;
    realtimeRef.current?.sendState(next);
  }

  function patch(changes: Partial<PlaybackState>, force = false): void {
    emit({ ...stateRef.current, ...changes }, force);
  }

  function playItem(item: MediaItem, startMs: number): CommandResult {
    itemRef.current = item;
    wantPlayingRef.current = true;
    pendingStartRef.current = startMs;
    loadSeqRef.current += 1;
    const seq = loadSeqRef.current;
    const base = stateRef.current;

    emit(
      { status: 'loading', item, positionMs: startMs, durationMs: 0, speed: base.speed, volume: base.volume },
      true,
    );
    // Carry the user's speed and volume preferences over to the new video.
    player.playbackRate = base.speed;
    player.volume = base.volume;
    player
      .replaceAsync({ uri: item.url, metadata: { title: item.title ?? hostOf(item.url) } })
      .catch(() => {
        if (seq !== loadSeqRef.current) return;
        pendingStartRef.current = null;
        wantPlayingRef.current = false;
        patch({ status: 'error', error: 'The TV could not load this video URL.' }, true);
      });
    return { ok: true };
  }

  function execute(command: Command): CommandResult {
    const base = stateRef.current;
    switch (command.type) {
      case 'play':
        return playItem(command.item, command.startPositionMs ?? 0);

      case 'pause': {
        if (!itemRef.current) return { ok: false, error: 'NOTHING_PLAYING' };
        wantPlayingRef.current = false;
        player.pause();
        patch({
          status: 'paused',
          positionMs: currentPositionMs() || base.positionMs,
          durationMs: currentDurationMs() || base.durationMs,
        });
        return { ok: true };
      }

      case 'resume': {
        if (!itemRef.current) return { ok: false, error: 'NOTHING_PLAYING' };
        if (pendingStartRef.current !== null) return { ok: false, error: 'NOT_READY' };
        if (base.status === 'error' || player.status !== 'readyToPlay') {
          return { ok: false, error: 'NOT_READY' };
        }
        wantPlayingRef.current = true;
        const durationMs = currentDurationMs() || base.durationMs;
        const positionMs = currentPositionMs();
        const atEnd = base.status === 'ended' || (durationMs > 0 && positionMs >= durationMs - 250);
        if (atEnd) player.currentTime = 0;
        patch(
          {
            status: 'playing',
            positionMs: atEnd ? 0 : positionMs,
            durationMs,
            error: undefined,
          },
          true,
        );
        player.play();
        return { ok: true };
      }

      case 'stop': {
        if (!itemRef.current) return { ok: true };
        wantPlayingRef.current = false;
        pendingStartRef.current = null;
        loadSeqRef.current += 1;
        player.pause();
        patch(
          {
            status: 'idle',
            positionMs: currentPositionMs() || base.positionMs,
            durationMs: currentDurationMs() || base.durationMs,
            error: undefined,
          },
          true,
        );
        return { ok: true };
      }

      case 'seek': {
        if (!itemRef.current) return { ok: false, error: 'NOTHING_PLAYING' };
        if (pendingStartRef.current !== null || base.status === 'error') {
          return { ok: false, error: 'NOT_READY' };
        }
        const durationMs = currentDurationMs() || base.durationMs;
        const target = durationMs > 0 ? Math.min(command.positionMs, durationMs) : command.positionMs;
        player.currentTime = target / 1000;
        const status =
          base.status === 'ended' && (durationMs === 0 || target < durationMs - 250)
            ? 'paused'
            : base.status;
        patch({ status, positionMs: target }, true);
        return { ok: true };
      }

      case 'setSpeed': {
        player.playbackRate = command.speed;
        patch({ speed: command.speed }, true);
        return { ok: true };
      }

      case 'setVolume': {
        player.volume = command.volume;
        patch({ volume: command.volume }, true);
        return { ok: true };
      }
    }
  }

  const executeRef = useRef(execute);
  useEffect(() => {
    executeRef.current = execute;
  });

  useEventListener(player, 'statusChange', ({ status }) => {
    if (status === 'error') {
      if (!itemRef.current) return;
      pendingStartRef.current = null;
      wantPlayingRef.current = false;
      patch(
        {
          status: 'error',
          error: 'The TV could not play this video. The link may be unsupported, offline, or blocked.',
        },
        true,
      );
      return;
    }
    if (status !== 'readyToPlay') return;
    const startMs = pendingStartRef.current;
    if (startMs === null) return;
    pendingStartRef.current = null;
    if (startMs > 0) player.currentTime = startMs / 1000;
    if (wantPlayingRef.current) {
      player.play();
    } else {
      patch({ status: 'paused', positionMs: startMs, durationMs: currentDurationMs() }, true);
    }
  });

  useEventListener(player, 'sourceLoad', ({ duration }) => {
    if (!itemRef.current) return;
    const durationMs = Math.round(duration * 1000);
    if (durationMs > 0) patch({ durationMs }, true);
  });

  useEventListener(player, 'playingChange', ({ isPlaying }) => {
    if (!itemRef.current) return;
    const base = stateRef.current;
    if (isPlaying) {
      if (base.status === 'playing') return;
      patch({
        status: 'playing',
        positionMs: currentPositionMs(),
        durationMs: currentDurationMs() || base.durationMs,
        error: undefined,
      });
    } else if (base.status === 'playing') {
      patch({
        status: 'paused',
        positionMs: currentPositionMs(),
        durationMs: currentDurationMs() || base.durationMs,
      });
    }
  });

  useEventListener(player, 'timeUpdate', ({ currentTime }) => {
    if (!itemRef.current) return;
    const base = stateRef.current;
    if (base.status !== 'playing' && base.status !== 'loading') return;
    patch({
      status: 'playing',
      positionMs: Math.max(0, Math.round(currentTime * 1000)),
      durationMs: currentDurationMs() || base.durationMs,
    });
  });

  useEventListener(player, 'playToEnd', () => {
    if (!itemRef.current) return;
    wantPlayingRef.current = false;
    const base = stateRef.current;
    const durationMs = currentDurationMs() || base.durationMs || base.positionMs;
    patch({ status: 'ended', positionMs: durationMs, durationMs }, true);
  });

  useEffect(() => {
    const realtime = new TvRealtime(deviceToken, {
      onStatus: (next) => setConnection(next),
      onCommand: (requestId, command) => {
        const result = executeRef.current(command);
        realtime.sendCommandResult(requestId, result.ok, result.error);
      },
    });
    realtimeRef.current = realtime;
    realtime.start();
    return () => {
      realtime.stop();
      if (realtimeRef.current === realtime) realtimeRef.current = null;
    };
  }, [deviceToken]);

  useEffect(() => {
    if (connection === 'unpaired') onUnpaired();
  }, [connection, onUnpaired]);

  // After a reconnect the server may have missed updates, so publish the current state.
  useEffect(() => {
    if (connection === 'online') emit(stateRef.current, true);
  }, [connection]);

  const status = uiState.status;
  const item = uiState.item;
  const title = item ? item.title || hostOf(item.url) : '';
  const hasDuration = uiState.durationMs > 0;

  return (
    <View style={styles.root}>
      <VideoView player={player} style={StyleSheet.absoluteFill} nativeControls={false} contentFit="contain" />

      {connection !== 'online' && connection !== 'unpaired' ? (
        <View style={styles.connBadge}>
          <ActivityIndicator size="small" color={colors.warning} />
          <Text style={styles.connText}>Reconnecting to CineLink…</Text>
        </View>
      ) : null}

      {status === 'idle' ? (
        <View style={styles.fullOverlay}>
          <BrandMark size={76} />
          <Text style={styles.brandName}>CineLink</Text>
          <Text style={styles.idleHeading}>{item ? 'Playback stopped' : 'Ready to play'}</Text>
          {item ? (
            <Text style={styles.idleTitle} numberOfLines={1}>
              {title}
            </Text>
          ) : null}
          <Text style={styles.idleBody}>
            {item
              ? 'Press Resume on your phone to continue, or send a new video URL from the CineLink app.'
              : 'Open CineLink on your phone and send a video URL to start watching on this TV.'}
          </Text>
        </View>
      ) : null}

      {status === 'loading' ? (
        <View style={styles.fullOverlay}>
          <ActivityIndicator size="large" color={colors.accent} />
          <Text style={styles.loadingTitle}>Loading video…</Text>
          {item ? (
            <Text style={styles.idleTitle} numberOfLines={2}>
              {title}
            </Text>
          ) : null}
        </View>
      ) : null}

      {status === 'error' ? (
        <View style={styles.fullOverlay}>
          <View style={styles.errorPill}>
            <Text style={styles.errorPillText}>PLAYBACK ERROR</Text>
          </View>
          <Text style={styles.errorHeading}>Couldn’t play this video</Text>
          {item ? (
            <Text style={styles.errorTitle} numberOfLines={2}>
              {title}
            </Text>
          ) : null}
          <Text style={styles.errorText}>{uiState.error ?? 'The TV could not load this video.'}</Text>
          <Text style={styles.errorHint}>
            Send a direct video link the TV can reach (MP4, HLS .m3u8 or DASH .mpd). DRM-protected pages
            and web pages that hide their video stream won’t work.
          </Text>
        </View>
      ) : null}

      {(status === 'paused' || status === 'ended') && item ? (
        <View style={styles.bottomPanel}>
          <View style={styles.panelTopRow}>
            <View style={styles.panelStatusRow}>
              <Text style={styles.panelStatus}>{status === 'paused' ? 'Paused' : 'Finished'}</Text>
              {uiState.speed !== 1 ? (
                <Text style={styles.panelBadge}>{uiState.speed}x speed</Text>
              ) : null}
            </View>
            <Text style={styles.panelTime}>
              {formatTime(uiState.positionMs)} / {hasDuration ? formatTime(uiState.durationMs) : '--:--'}
            </Text>
          </View>
          <Text style={styles.panelTitle} numberOfLines={1}>
            {title}
          </Text>
          <ProgressBar positionMs={uiState.positionMs} durationMs={uiState.durationMs} height={8} />
          <Text style={styles.panelHint}>
            {status === 'paused'
              ? 'Use your phone to resume, seek, change speed or volume.'
              : 'Press Replay or Play on your phone to watch again.'}
          </Text>
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    backgroundColor: colors.black,
  },
  fullOverlay: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    backgroundColor: colors.bg,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 64,
  },
  brandName: {
    color: colors.text,
    fontSize: 28,
    fontWeight: '800',
    letterSpacing: 0.4,
    marginTop: 14,
  },
  idleHeading: {
    color: colors.text,
    fontSize: 36,
    fontWeight: '800',
    marginTop: 24,
    textAlign: 'center',
  },
  idleTitle: {
    color: colors.text,
    fontSize: 22,
    fontWeight: '600',
    marginTop: 12,
    textAlign: 'center',
  },
  idleBody: {
    color: colors.muted,
    fontSize: 18,
    lineHeight: 27,
    marginTop: 12,
    textAlign: 'center',
    maxWidth: 640,
  },
  loadingTitle: {
    color: colors.text,
    fontSize: 24,
    fontWeight: '700',
    marginTop: 20,
    textAlign: 'center',
  },
  errorPill: {
    backgroundColor: colors.dangerSoft,
    borderRadius: radius.pill,
    paddingHorizontal: 16,
    paddingVertical: 7,
  },
  errorPillText: {
    color: colors.danger,
    fontSize: 14,
    fontWeight: '700',
    letterSpacing: 1.2,
  },
  errorHeading: {
    color: colors.text,
    fontSize: 36,
    fontWeight: '800',
    marginTop: 20,
    textAlign: 'center',
  },
  errorTitle: {
    color: colors.muted,
    fontSize: 20,
    fontWeight: '600',
    marginTop: 10,
    textAlign: 'center',
  },
  errorText: {
    color: colors.danger,
    fontSize: 17,
    lineHeight: 25,
    marginTop: 14,
    textAlign: 'center',
    maxWidth: 680,
  },
  errorHint: {
    color: colors.muted,
    fontSize: 15,
    lineHeight: 23,
    marginTop: 14,
    textAlign: 'center',
    maxWidth: 680,
  },
  bottomPanel: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    backgroundColor: 'rgba(5, 8, 13, 0.9)',
    paddingHorizontal: 48,
    paddingTop: 24,
    paddingBottom: 40,
  },
  panelTopRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 10,
  },
  panelStatusRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 14,
  },
  panelStatus: {
    color: colors.accent,
    fontSize: 16,
    fontWeight: '800',
    letterSpacing: 1.2,
    textTransform: 'uppercase',
  },
  panelBadge: {
    color: colors.info,
    fontSize: 15,
    fontWeight: '700',
  },
  panelTime: {
    color: colors.muted,
    fontSize: 16,
    fontWeight: '600',
    fontVariant: ['tabular-nums'],
  },
  panelTitle: {
    color: colors.text,
    fontSize: 28,
    fontWeight: '800',
    marginBottom: 14,
  },
  panelHint: {
    color: colors.muted,
    fontSize: 15,
    marginTop: 12,
  },
  connBadge: {
    position: 'absolute',
    top: 24,
    right: 28,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: 'rgba(5, 8, 13, 0.82)',
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: radius.pill,
  },
  connText: {
    color: colors.warning,
    fontSize: 14,
    fontWeight: '600',
  },
});
