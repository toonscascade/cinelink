import { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import { useKeepAwake } from 'expo-keep-awake';
import QRCode from 'react-native-qrcode-svg';
import { BrandMark, Button } from '../components/ui';
import { apiRequest, type PairingStatusResponse } from '../core/api';
import { errorMessage, formatTime } from '../core/format';
import { randomHex } from '../core/ids';
import { qrPayloadFor } from '../core/pairing';
import { colors, radius } from '../core/theme';

interface PairSession {
  pairingId: string;
  code: string;
  expiresAt: string;
  deviceToken: string;
}

export function TvPairScreen({ onPaired }: { onPaired: (deviceToken: string) => void }) {
  useKeepAwake();
  const { width, height } = useWindowDimensions();
  const [session, setSession] = useState<PairSession | null>(null);
  const [startError, setStartError] = useState<string | null>(null);
  const [pollWarning, setPollWarning] = useState<string | null>(null);
  const [now, setNow] = useState(() => Date.now());

  const startPairing = useCallback(async () => {
    setSession(null);
    setStartError(null);
    setPollWarning(null);
    try {
      const deviceToken = randomHex(32);
      const data = await apiRequest<{ pairingId: string; code: string; expiresAt: string }>(
        '/api/pair/start',
        {
          method: 'POST',
          auth: 'none',
          body: { deviceName: 'Android TV', deviceToken },
        },
      );
      setSession({ ...data, deviceToken });
      setNow(Date.now());
    } catch (err) {
      setStartError(errorMessage(err));
    }
  }, []);

  useEffect(() => {
    void startPairing();
  }, [startPairing]);

  // While a code is on screen, poll until a phone claims it; expired codes renew automatically.
  useEffect(() => {
    if (!session) return;
    let cancelled = false;
    let inFlight = false;

    const poll = async () => {
      if (cancelled || inFlight) return;
      inFlight = true;
      try {
        const status = await apiRequest<PairingStatusResponse>(
          `/api/pair/status/${session.pairingId}`,
          { auth: { token: session.deviceToken } },
        );
        if (cancelled) return;
        setPollWarning(null);
        if (status.status === 'claimed' && status.device) {
          onPaired(session.deviceToken);
        } else if (status.status === 'expired') {
          void startPairing();
        }
      } catch (err) {
        if (!cancelled) setPollWarning(errorMessage(err));
      } finally {
        inFlight = false;
      }
    };

    const timer = setInterval(() => void poll(), 2000);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [session, onPaired, startPairing]);

  useEffect(() => {
    if (!session) return;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [session]);

  const wide = width >= 700;
  const qrSize = Math.max(140, Math.min(220, Math.round(Math.min(width, height) * 0.4)));
  const codeSize = Math.max(44, Math.min(72, Math.round(width * 0.075)));
  const remainingMs = session ? Math.max(0, Date.parse(session.expiresAt) - now) : 0;

  return (
    <View style={[styles.root, wide ? styles.rootWide : styles.rootNarrow]}>
      <View style={[styles.left, wide && styles.leftWide]}>
        <View style={styles.brandRow}>
          <BrandMark size={44} />
          <Text style={styles.brandName}>CineLink</Text>
        </View>

        <Text style={styles.heading}>Pair your TV</Text>
        <Text style={styles.body}>
          On your phone, open CineLink, sign in, and go to Devices → Pair a TV. Scan the QR code or enter
          the code shown here.
        </Text>

        {session ? (
          <>
            <View style={styles.codeCard}>
              <Text style={styles.codeLabel}>PAIRING CODE</Text>
              <Text style={[styles.code, { fontSize: codeSize, letterSpacing: codeSize * 0.16 }]}>
                {session.code}
              </Text>
            </View>
            <Text style={styles.expiry}>
              {remainingMs > 0 ? `Code expires in ${formatTime(remainingMs)}` : 'Getting a fresh code…'}
            </Text>
            {pollWarning ? (
              <Text style={styles.warning} numberOfLines={2}>
                {pollWarning}
              </Text>
            ) : null}
          </>
        ) : startError ? (
          <View style={styles.errorBox}>
            <Text style={styles.errorText}>{startError}</Text>
            <Button label="Try again" onPress={() => void startPairing()} style={styles.retry} />
          </View>
        ) : (
          <View style={styles.loadingRow}>
            <ActivityIndicator color={colors.accent} size="large" />
            <Text style={styles.expiry}>Preparing your pairing code…</Text>
          </View>
        )}
      </View>

      {session ? (
        <View style={styles.qrCard}>
          <View style={styles.qrInner}>
            <QRCode value={qrPayloadFor(session.code)} size={qrSize} color="#05080D" backgroundColor="#FFFFFF" />
          </View>
          <Text style={styles.qrCaption}>Scan with the CineLink app</Text>
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    backgroundColor: colors.bg,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 56,
    paddingVertical: 32,
  },
  rootWide: {
    flexDirection: 'row',
    gap: 56,
  },
  rootNarrow: {
    flexDirection: 'column',
    gap: 28,
  },
  left: {
    width: '100%',
  },
  leftWide: {
    flex: 1,
    maxWidth: 560,
  },
  brandRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    marginBottom: 22,
  },
  brandName: {
    color: colors.text,
    fontSize: 24,
    fontWeight: '800',
  },
  heading: {
    color: colors.text,
    fontSize: 42,
    fontWeight: '800',
    letterSpacing: 0.2,
  },
  body: {
    color: colors.muted,
    fontSize: 18,
    lineHeight: 27,
    marginTop: 10,
  },
  codeCard: {
    marginTop: 24,
    backgroundColor: colors.surface,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: colors.borderSoft,
    paddingHorizontal: 24,
    paddingVertical: 18,
    alignItems: 'center',
  },
  codeLabel: {
    color: colors.muted,
    fontSize: 13,
    fontWeight: '700',
    letterSpacing: 2,
    marginBottom: 6,
  },
  code: {
    color: colors.text,
    fontWeight: '800',
  },
  expiry: {
    color: colors.muted,
    fontSize: 16,
    marginTop: 14,
  },
  warning: {
    color: colors.warning,
    fontSize: 14,
    marginTop: 8,
  },
  loadingRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 14,
    marginTop: 28,
  },
  errorBox: {
    marginTop: 24,
    backgroundColor: colors.dangerSoft,
    borderRadius: radius.lg,
    padding: 20,
  },
  errorText: {
    color: colors.danger,
    fontSize: 17,
    lineHeight: 25,
  },
  retry: {
    marginTop: 16,
    alignSelf: 'flex-start',
  },
  qrCard: {
    backgroundColor: colors.white,
    borderRadius: radius.xl,
    padding: 16,
    alignItems: 'center',
    gap: 10,
  },
  qrInner: {
    backgroundColor: colors.white,
  },
  qrCaption: {
    color: '#0B0F17',
    fontSize: 14,
    fontWeight: '700',
  },
});
